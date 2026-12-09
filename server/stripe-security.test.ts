import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { before, after } from "node:test";
import { and, eq } from "drizzle-orm";
import { db, pool } from "./db";
import { storage } from "./storage";
import { gifts, stripePaymentRecords, subscriptions } from "@shared/schema";
import { STRIPE_PRODUCTS } from "./stripe-products";
import { fulfillStripeCheckoutSession } from "./stripe-payments";

after(() => pool.end());
before(async () => {
  // Never let these writes run against the app's public tables, even when a
  // developer accidentally invokes node --test directly instead of npm test.
  const expected = process.env.RELEASE_TEST_SCHEMA;
  assert.match(expected ?? "", /^release_regression_[a-f0-9]{24}$/);
  const { rows } = await pool.query("SELECT current_schema() AS schema");
  assert.equal(rows[0].schema, expected, "Database regressions require their isolated schema");
});

test("Stripe fulfillment rejects unpaid, unknown, and mispriced sessions", async () => {
  const base = {
    id: `cs_test_${randomBytes(8).toString("hex")}`,
    object: "checkout.session" as const,
    payment_status: "paid" as const,
    currency: "usd",
    metadata: { userId: "stripe-test-user", productKey: "premium_monthly" },
    amount_total: STRIPE_PRODUCTS.premium_monthly.amountCents + 1,
  };

  await assert.rejects(() => fulfillStripeCheckoutSession(base as any), /amount does not match/);
  await assert.deepEqual(
    await fulfillStripeCheckoutSession({ ...base, payment_status: "unpaid", amount_total: STRIPE_PRODUCTS.premium_monthly.amountCents } as any),
    { fulfilled: false },
  );
  await assert.rejects(
    () => fulfillStripeCheckoutSession({
      ...base,
      amount_total: STRIPE_PRODUCTS.premium_monthly.amountCents,
      metadata: { userId: "stripe-test-user", productKey: "not-a-product" },
    } as any),
    /metadata is invalid/,
  );
});

test("paid gifts survive webhook-first fulfillment and remain redeemable exactly once", async () => {
  const suffix = randomBytes(12).toString("hex");
  const purchaserId = `stripe-gift-buyer-${suffix}`;
  const recipientId = `stripe-gift-recipient-${suffix}`;
  const sessionId = `cs_test_gift_${suffix}`;
  const session = {
    id: sessionId, payment_status: "paid", currency: "usd",
    metadata: { userId: purchaserId, productKey: "gift_6_months" },
    amount_total: STRIPE_PRODUCTS.gift_6_months.amountCents,
  };
  try {
    // Same fulfillment function used by the signed webhook, before browser return.
    const first = await fulfillStripeCheckoutSession(session as any);
    assert.equal(first.fulfilled, true);
    assert.match(first.giftCode!, /^[A-F0-9]{12}$/);
    const replay = await fulfillStripeCheckoutSession(session as any);
    assert.deepEqual(replay, { fulfilled: false, giftCode: first.giftCode, giftMonths: 6 });
    const gift = await storage.getGiftByCheckoutSession(sessionId, purchaserId);
    assert.equal(gift?.code, first.giftCode);
    assert.equal(gift?.recipientEmail, null);
    assert.equal(await storage.getGiftByCheckoutSession(sessionId, recipientId), undefined);
    const history = await storage.getBillingHistory(purchaserId);
    assert.equal(history.giftsSent.length, 1);
    assert.equal(history.giftsSent[0].code, first.giftCode);
    assert.equal(history.payments.length, 1);
    assert.equal((await storage.getBillingHistory(recipientId)).giftsSent.length, 0);
    assert.equal((await storage.redeemGift(first.giftCode!, purchaserId)).success, false);
    const results = await Promise.all([
      storage.redeemGift(first.giftCode!, recipientId),
      storage.redeemGift(first.giftCode!, recipientId),
    ]);
    assert.equal(results.filter(r => r.success).length, 1);
    assert.equal((await storage.getSubscription(recipientId))?.status, "active");
    assert.equal((await storage.getGiftByCode(first.giftCode!))?.redeemedBy, recipientId);
    assert.equal((await fulfillStripeCheckoutSession(session as any)).giftCode, first.giftCode);
  } finally {
    // Only unique fixture identifiers are ever deleted, never existing accounts.
    await db.delete(subscriptions).where(eq(subscriptions.userId, recipientId));
    await db.delete(gifts).where(and(eq(gifts.stripeSessionId, sessionId), eq(gifts.purchaserId, purchaserId)));
    await db.delete(stripePaymentRecords).where(and(
      eq(stripePaymentRecords.sessionId, sessionId), eq(stripePaymentRecords.userId, purchaserId),
    ));
  }
});

test("Stripe session fulfillment is idempotent under concurrent replay", async () => {
  const suffix = randomBytes(8).toString("hex");
  const sessionId = `cs_test_${suffix}`;
  const userId = `stripe-test-user-${suffix}`;
  const payment = {
    productKey: "premium_monthly",
    amountCents: STRIPE_PRODUCTS.premium_monthly.amountCents,
    currency: "usd",
  };
  const subscription = {
    userId,
    status: "active" as const,
    billingCycle: "monthly" as const,
  };

  try {
    const results = await Promise.all([
      storage.claimStripeCheckoutSession(sessionId, userId, payment, subscription),
      storage.claimStripeCheckoutSession(sessionId, userId, payment, subscription),
    ]);
    assert.equal(results.filter((result) => result.claimed).length, 1);
  } finally {
    await db.delete(subscriptions).where(eq(subscriptions.userId, userId));
    await db.delete(stripePaymentRecords).where(and(
      eq(stripePaymentRecords.sessionId, sessionId),
      eq(stripePaymentRecords.userId, userId),
    ));
  }
});