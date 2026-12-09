import crypto from "crypto";
import Stripe from "stripe";
import { sendGiftEmail } from "./lib/email";
import { storage } from "./storage";
import { STRIPE_PRODUCTS, StripeProductKey } from "./stripe-products";

const stripeProductKey = (value: unknown): StripeProductKey | null => {
  if (typeof value !== "string" || !(value in STRIPE_PRODUCTS)) return null;
  return value as StripeProductKey;
};

export async function fulfillStripeCheckoutSession(
  session: Stripe.Checkout.Session,
): Promise<{ fulfilled: boolean; giftCode?: string; giftMonths?: number }> {
  if (session.payment_status !== "paid") return { fulfilled: false };
  const productKey = stripeProductKey(session.metadata?.productKey);
  const userId = session.metadata?.userId;
  if (!productKey || !userId || !session.amount_total || session.currency !== "usd") {
    throw new Error("Stripe checkout session metadata is invalid");
  }

  const product = STRIPE_PRODUCTS[productKey];
  if (session.amount_total !== product.amountCents) {
    throw new Error("Stripe checkout session amount does not match the product");
  }

  const giftMonths = product.giftMonths;
  const recipientEmail = session.metadata?.recipientEmail || null;
  const subscription =
    productKey === "premium_monthly"
      ? {
          userId,
          status: "active" as const,
          billingCycle: "monthly" as const,
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        }
      : productKey === "premium_annual"
        ? {
            userId,
            status: "active" as const,
            billingCycle: "annual" as const,
            currentPeriodStart: new Date(),
            currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
          }
        : productKey === "video_upgrade"
          ? { userId, hasVideoAccess: true }
          : undefined;

  for (let attempt = 0; attempt < 5; attempt++) {
    const gift = giftMonths
      ? {
          code: crypto.randomBytes(6).toString("hex").toUpperCase(),
          months: giftMonths,
          purchaserId: userId,
          recipientEmail,
          status: "pending" as const,
          stripeSessionId: session.id,
          expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        }
      : undefined;
    try {
      const result = await storage.claimStripeCheckoutSession(
        session.id,
        userId,
        {
          productKey,
          amountCents: session.amount_total,
          currency: session.currency,
          giftMonths,
          recipientEmail,
        },
        subscription,
        gift,
      );
      if (!result.claimed) {
        // A webhook may have fulfilled before the buyer's redirect. Recover the
        // already-persisted code, scoped to its purchaser, without minting a gift.
        const existingGift = giftMonths
          ? await storage.getGiftByCheckoutSession(session.id, userId)
          : undefined;
        return { fulfilled: false, ...(existingGift ? {
          giftCode: existingGift.code, giftMonths: existingGift.months,
        } : {}) };
      }

      if (result.gift && recipientEmail) {
        const senderName = (session.customer_details?.name || null);
        if (await sendGiftEmail(recipientEmail, result.gift.code, giftMonths!, senderName)) {
          await storage.markGiftSent(result.gift.id);
        }
      }
      return { fulfilled: true, giftCode: result.gift?.code, giftMonths: result.gift?.months };
    } catch (error: any) {
      if (error?.code === "23505" && error?.detail?.includes("gifts_code_unique") && attempt < 4) continue;
      throw error;
    }
  }
  throw new Error("Unable to generate a unique gift code");
}