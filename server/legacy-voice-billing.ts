import Stripe from "stripe";
import { getUncachableStripeClient, isStripeReady } from "./stripeClient";
import { activateLegacyVoiceSubscription, syncLegacyVoiceSubscriptionFromWebhook,
  settleLegacyVoiceUsage, listPendingLegacyVoiceUsageIds } from "./legacy-voice-storage";

function dateFromUnix(value: unknown): Date | null {
  return typeof value === "number" && Number.isFinite(value) ? new Date(value * 1000) : null;
}

function subscriptionPeriod(subscription: Stripe.Subscription) {
  const legacy = subscription as Stripe.Subscription & { current_period_start?: number; current_period_end?: number };
  const baseItem = subscription.items.data.find(item => item.price.id === subscription.metadata.basePriceId) ||
    subscription.items.data[0];
  return {
    currentPeriodStart: dateFromUnix(legacy.current_period_start ?? baseItem?.current_period_start),
    currentPeriodEnd: dateFromUnix(legacy.current_period_end ?? baseItem?.current_period_end),
  };
}

function metadataInteger(metadata: Stripe.Metadata | null | undefined, key: string): number | null {
  const value = metadata?.[key];
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function metadataRole(metadata: Stripe.Metadata | null | undefined): "speaker" | "contact" | null {
  const role = metadata?.payerRole;
  return role === "speaker" || role === "contact" ? role : null;
}

async function syncFromSubscription(subscription: Stripe.Subscription): Promise<void> {
  if (subscription.metadata?.productKey !== "legacy_voice") return;
  const profileId = metadataInteger(subscription.metadata, "profileId");
  const payerUserId = subscription.metadata.payerUserId;
  const payerRole = metadataRole(subscription.metadata);
  const contactId = metadataInteger(subscription.metadata, "contactId");
  if (!profileId || !payerUserId || !payerRole || (payerRole === "contact" && !contactId)) return;
  const basePriceId = subscription.metadata.basePriceId || null;
  const meterPriceId = subscription.metadata.meterPriceId || null;
  const rateValue = Number(subscription.metadata.usageRateCentsPerMinute);
  await syncLegacyVoiceSubscriptionFromWebhook({
    profileId,
    payerUserId,
    payerRole,
    contactId,
    stripeCustomerId: typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id ?? null,
    stripeSubscriptionId: subscription.id,
    basePriceId,
    meterPriceId,
    usageRateCentsPerMinute: Number.isSafeInteger(rateValue) && rateValue > 0 ? rateValue : null,
    status: subscription.status,
    ...subscriptionPeriod(subscription),
  });
}

export async function confirmLegacyVoiceMeterUsage(usageId: number) {
  return settleLegacyVoiceUsage(usageId, recordLegacyVoiceMeterUsage);
}

export async function reconcilePendingLegacyVoiceMeterUsage(): Promise<void> {
  if (!isStripeReady()) return;
  for (const usageId of await listPendingLegacyVoiceUsageIds()) {
    try {
      await confirmLegacyVoiceMeterUsage(usageId);
    } catch {
      // An ambiguous response is still pending. Reuse its durable identifier
      // on the next tick instead of creating another charge or hiding it.
      console.warn(`[legacy-voice] Billing confirmation ${usageId} remains pending`);
    }
  }
}

export function startLegacyVoiceMeterReconciliation(): void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await reconcilePendingLegacyVoiceMeterUsage(); }
    catch { console.warn("[legacy-voice] Billing reconciliation will retry"); }
    finally { running = false; }
  };
  void run();
  setInterval(() => { void run(); }, 60_000).unref();
}

export async function processLegacyVoiceStripeEvent(event: Stripe.Event): Promise<boolean> {
  const object = event.data.object as any;
  if (event.type === "checkout.session.completed" && object.metadata?.productKey === "legacy_voice") {
    const subscriptionId = typeof object.subscription === "string"
      ? object.subscription
      : object.subscription?.id;
    if (!subscriptionId) return true;
    const stripeCustomerId = typeof object.customer === "string" ? object.customer : object.customer?.id ?? null;
    const paymentReady = object.payment_status === "paid" || object.payment_status === "no_payment_required";
    const stripe = await getUncachableStripeClient();
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    const completed = await activateLegacyVoiceSubscription({
      checkoutSessionId: object.id,
      stripeCustomerId,
      stripeSubscriptionId: subscriptionId,
      status: paymentReady ? subscription.status : "incomplete",
      ...subscriptionPeriod(subscription),
    });
    if (!completed) {
      const profileId = metadataInteger(object.metadata, "profileId");
      const payerUserId = object.metadata.payerUserId;
      const payerRole = metadataRole(object.metadata);
      const contactId = metadataInteger(object.metadata, "contactId");
      if (profileId && payerUserId && payerRole && (payerRole !== "contact" || contactId)) {
        await syncLegacyVoiceSubscriptionFromWebhook({
          profileId,
          payerUserId,
          payerRole,
          contactId,
          stripeCustomerId,
          stripeSubscriptionId: subscriptionId,
          basePriceId: object.metadata.basePriceId || null,
          meterPriceId: object.metadata.meterPriceId || null,
          usageRateCentsPerMinute: metadataInteger(object.metadata, "usageRateCentsPerMinute"),
          status: paymentReady ? subscription.status : "incomplete",
          ...subscriptionPeriod(subscription),
        });
      }
    }
    return true;
  }

  if (event.type.startsWith("customer.subscription.")) {
    if (object.metadata?.productKey !== "legacy_voice") return false;
    const stripe = await getUncachableStripeClient();
    await syncFromSubscription(await stripe.subscriptions.retrieve(object.id));
    return true;
  }

  if (event.type === "invoice.payment_failed" || event.type === "invoice.paid") {
    const subscriptionValue = object.subscription ?? object.parent?.subscription_details?.subscription;
    const subscriptionId = typeof subscriptionValue === "string" ? subscriptionValue : subscriptionValue?.id;
    if (!subscriptionId) return false;
    const liveStripe = await getUncachableStripeClient();
    const subscription = await liveStripe.subscriptions.retrieve(subscriptionId);
    if (subscription.metadata?.productKey !== "legacy_voice") return false;
    await syncFromSubscription(subscription);
    return true;
  }
  return false;
}

export async function recordLegacyVoiceMeterUsage(input: {
  customerId: string;
  durationSeconds: number;
  identifier: string;
  timestamp: number;
}): Promise<string> {
  if (!Number.isSafeInteger(input.durationSeconds) || input.durationSeconds <= 0) {
    throw new Error("Generated audio duration is invalid");
  }
  const stripe = await getUncachableStripeClient();
  await emitLegacyVoiceMeterEvent(stripe, input);
  return input.identifier;
}

export async function emitLegacyVoiceMeterEvent(
  stripe: Pick<Stripe, "billing">,
  input: {
    customerId: string;
    durationSeconds: number;
    identifier: string;
    timestamp: number;
  },
): Promise<void> {
  if (!Number.isSafeInteger(input.durationSeconds) || input.durationSeconds <= 0) {
    throw new Error("Generated audio duration is invalid");
  }
  await stripe.billing.meterEvents.create({
    event_name: "legacy_voice_generated_audio_seconds",
    identifier: input.identifier,
    timestamp: input.timestamp,
    payload: {
      stripe_customer_id: input.customerId,
      value: String(input.durationSeconds),
    },
  }, { idempotencyKey: `legacy-voice-meter-${input.identifier}` });
}
