/**
 * Explicitly authorized, real Stripe TEST-MODE checks. Never part of npm test.
 * This checks provider billing contracts, not live voice enrollment or the
 * application's end-to-end entitlement/webhook delivery.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { getUncachableStripeClient } from "../server/stripeClient";
import { getLegacyVoiceBasePriceId, getLegacyVoiceStripePrices } from "../server/stripe-products";
import { emitLegacyVoiceMeterEvent } from "../server/legacy-voice-billing";

if (!process.argv.includes("--authorized-test-mode")) {
  throw new Error("Explicit authorization required: --authorized-test-mode");
}

const stripe = await getUncachableStripeClient();
assert.equal((await stripe.balance.retrieve()).livemode, false, "Refusing live-mode billing checks");
const run = `legacy-billing-${randomUUID()}`;
const evidence: Record<string, unknown> = { run, startedAt: new Date().toISOString(), livemode: false };
const customers: string[] = [];
const sessions: string[] = [];
const subscriptions: string[] = [];
let clockId: string | undefined;
const cleanupErrors: string[] = [];

async function waitFor<T>(label: string, read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 120_000;
  do {
    const value = await read();
    if (ready(value)) return value;
    await new Promise(resolve => setTimeout(resolve, 5_000));
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${label}`);
}

async function priceSnapshot() {
  const result = [];
  for await (const price of stripe.prices.list({ limit: 100 })) {
    if (!price.metadata.hearmeout_product_key?.startsWith("legacy_voice")) {
      result.push({ id: price.id, active: price.active, amount: price.unit_amount_decimal, recurring: price.recurring });
    }
  }
  return result.sort((a, b) => a.id.localeCompare(b.id));
}

try {
  const before = await priceSnapshot();
  const original = await getLegacyVoiceStripePrices(30);
  const changed = await getLegacyVoiceStripePrices(60);
  assert.equal(await getLegacyVoiceBasePriceId(), original.basePriceId);
  assert.equal(changed.basePriceId, original.basePriceId);
  assert.notEqual(changed.meterPriceId, original.meterPriceId);
  const base = await stripe.prices.retrieve(original.basePriceId);
  assert.equal(base.unit_amount, 2499);
  assert.equal(base.recurring?.interval, "month");
  evidence.prices = { original, changed, baseAmountCents: base.unit_amount, interval: base.recurring?.interval };

  const frozenTime = Math.floor(Date.now() / 1000);
  const clock = await stripe.testHelpers.testClocks.create({ frozen_time: frozenTime, name: run });
  clockId = clock.id;
  async function customer(role: string) {
    const created = await stripe.customers.create({
      name: `${run}-${role}`,
      test_clock: clock.id,
      metadata: { verification_run: run },
    });
    customers.push(created.id);
    const payment = await stripe.paymentMethods.attach("pm_card_visa", { customer: created.id });
    await stripe.customers.update(created.id, { invoice_settings: { default_payment_method: payment.id } });
    return created;
  }
  const speaker = await customer("speaker");
  const contact = await customer("contact");
  // Do not use application profile/user metadata: the workspace's existing
  // webhook must not create or modify account entitlements for these fixtures.
  for (const [role, payer] of [["speaker", speaker], ["contact", contact]] as const) {
    const session = await stripe.checkout.sessions.create({
      mode: "subscription", customer: payer.id,
      line_items: [
        { price: original.basePriceId, quantity: 1 },
        ...(role === "contact" ? [{ price: original.meterPriceId }] : []),
      ],
      success_url: "https://example.test/success",
      cancel_url: "https://example.test/cancel",
      metadata: { verification_run: run, verification_role: role },
    });
    sessions.push(session.id);
    assert.equal((await stripe.checkout.sessions.retrieve(session.id)).status, "open");
  }
  evidence.checkout = { openSessions: sessions, hostedPaymentCompletionVerified: false };
  const speakerSub = await stripe.subscriptions.create({
    customer: speaker.id, items: [{ price: original.basePriceId }],
    metadata: { verification_run: run },
  });
  subscriptions.push(speakerSub.id);
  const contactSub = await stripe.subscriptions.create({
    customer: contact.id,
    items: [{ price: original.basePriceId }, { price: original.meterPriceId }],
    metadata: { verification_run: run },
  });
  subscriptions.push(contactSub.id);
  assert.equal(speakerSub.status, "active");
  assert.equal(contactSub.status, "active");
  const periodStart = contactSub.items.data[0].current_period_start;
  const periodEnd = contactSub.items.data[0].current_period_end;
  assert.ok(periodEnd > periodStart);
  assert.equal(contactSub.items.data[1].price.id, original.meterPriceId);
  evidence.subscriptions = {
    speaker: speakerSub.id, contact: contactSub.id, periodStart, periodEnd,
    originalContactMeterPrice: contactSub.items.data[1].price.id,
    originalContactRateStillCentsPerMinute: 30,
  };

  const identifier = `${run}-43-seconds`;
  const usage = { customerId: contact.id, durationSeconds: 43, identifier, timestamp: frozenTime };
  await emitLegacyVoiceMeterEvent(stripe, usage);
  await emitLegacyVoiceMeterEvent(stripe, usage);
  const meter = (await stripe.prices.retrieve(original.meterPriceId)).recurring?.meter;
  assert.ok(typeof meter === "string");
  const summary = await waitFor("43 deduplicated generated seconds",
    () => stripe.billing.meters.listEventSummaries(meter, {
      customer: contact.id, start_time: periodStart, end_time: periodEnd,
    }),
    result => result.data.reduce((sum, row) => sum + row.aggregated_value, 0) === 43);
  evidence.usage = {
    identifier, attempts: 2, generatedSeconds: 43,
    stripeAggregatedSeconds: summary.data.reduce((sum, row) => sum + row.aggregated_value, 0),
    estimatedUsageCents: Math.ceil(43 * 30 / 60),
  };
  const renewal = await stripe.subscriptions.update(speakerSub.id, { cancel_at_period_end: true });
  assert.equal(renewal.cancel_at_period_end, true);
  await stripe.testHelpers.testClocks.advance(clock.id, { frozen_time: periodEnd + 60 });
  await waitFor("billing clock", () => stripe.testHelpers.testClocks.retrieve(clock.id), value => value.status === "ready");
  const invoice = await waitFor("renewal invoice", () => stripe.invoices.list({ subscription: contactSub.id, limit: 10 }),
    result => result.data.some(item => item.billing_reason === "subscription_cycle"));
  const usageInvoice = invoice.data.find(item => item.billing_reason === "subscription_cycle")!;
  const lines = await stripe.invoices.listLineItems(usageInvoice.id, { limit: 100 });
  const usageLine = lines.data.find(line => line.pricing?.price_details?.price === original.meterPriceId);
  assert.ok(usageLine, "Metered usage must appear on the Stripe invoice");
  assert.equal(usageLine.quantity, 43);
  assert.equal(usageLine.amount, 22);
  assert.equal(usageInvoice.total, 2521);
  assert.equal((await stripe.subscriptions.retrieve(speakerSub.id)).status, "canceled");
  evidence.invoice = { id: usageInvoice.id, status: usageInvoice.status, usageQuantity: usageLine.quantity,
    usageAmountCents: usageLine.amount, totalCents: usageInvoice.total };
  evidence.speakerCancellation = "Canceled at period end";

  if (usageInvoice.status === "draft") await stripe.invoices.finalizeInvoice(usageInvoice.id);
  if ((await stripe.invoices.retrieve(usageInvoice.id)).status === "open") {
    await stripe.invoices.pay(usageInvoice.id);
  }
  const paid = await waitFor("successful invoice payment", () => stripe.invoices.retrieve(usageInvoice.id),
    value => value.status === "paid");
  assert.equal(paid.amount_paid, 2521);
  const failedPayment = await stripe.paymentMethods.attach("pm_card_chargeCustomerFail", { customer: contact.id });
  await stripe.customers.update(contact.id, { invoice_settings: { default_payment_method: failedPayment.id } });
  const nextPeriodEnd = (await stripe.subscriptions.retrieve(contactSub.id)).items.data[0].current_period_end;
  await stripe.testHelpers.testClocks.advance(clock.id, { frozen_time: nextPeriodEnd + 60 });
  await waitFor("failure clock", () => stripe.testHelpers.testClocks.retrieve(clock.id), value => value.status === "ready");
  const failedInvoices = await stripe.invoices.list({ subscription: contactSub.id, limit: 10 });
  const failing = failedInvoices.data.find(item => item.status === "draft");
  if (failing) {
    const finalized = await stripe.invoices.finalizeInvoice(failing.id);
    try { await stripe.invoices.pay(finalized.id); } catch (error) {
      if ((error as { code?: string }).code !== "card_declined") throw error;
    }
  }
  const delinquent = await waitFor("past-due subscription", () => stripe.subscriptions.retrieve(contactSub.id),
    value => value.status === "past_due");
  evidence.paymentFailure = { subscriptionStatus: delinquent.status, applicationEntitlementRemovalVerified: false };
  assert.deepEqual(await priceSnapshot(), before, "Non-Legacy-Voice prices must remain unchanged");
  evidence.otherPricesUnchanged = true;
  evidence.result = "Provider contract checks passed; application end-to-end checks remain separate";
} catch (error) {
  evidence.result = "Incomplete";
  evidence.error = error instanceof Error ? error.message : "Unknown failure";
  process.exitCode = 1;
} finally {
  for (const id of sessions) {
    try {
      if ((await stripe.checkout.sessions.retrieve(id)).status === "open") await stripe.checkout.sessions.expire(id);
    } catch { cleanupErrors.push(`expire checkout ${id}`); }
  }
  for (const id of subscriptions) {
    try {
      if ((await stripe.subscriptions.retrieve(id)).status !== "canceled") await stripe.subscriptions.cancel(id);
    } catch { cleanupErrors.push(`cancel subscription ${id}`); }
  }
  if (clockId) {
    try { await stripe.testHelpers.testClocks.del(clockId); }
    catch { cleanupErrors.push(`delete test clock ${clockId}`); }
  }
  evidence.cleanupErrors = cleanupErrors;
  if (cleanupErrors.length) process.exitCode = 1;
  evidence.finishedAt = new Date().toISOString();
  await mkdir("generated-artifacts/legacy-voice", { recursive: true });
  await writeFile("generated-artifacts/legacy-voice/stripe-verification.json", JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
}
