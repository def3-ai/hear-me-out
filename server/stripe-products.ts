import Stripe from "stripe";
import { getUncachableStripeClient } from "./stripeClient";
import {
  GIFT_PRICE_1_MONTH,
  GIFT_PRICE_6_MONTHS,
  GIFT_PRICE_12_MONTHS,
  PREMIUM_PRICE_ANNUAL,
  PREMIUM_PRICE_MONTHLY,
  VIDEO_UPGRADE_PRICE,
} from "@shared/schema";

export const STRIPE_PRODUCTS = {
  premium_monthly: { name: "HearMeOut Premium — Monthly", amountCents: Math.round(PREMIUM_PRICE_MONTHLY * 100), giftMonths: undefined },
  premium_annual: { name: "HearMeOut Premium — Annual", amountCents: Math.round(PREMIUM_PRICE_ANNUAL * 100), giftMonths: undefined },
  video_upgrade: { name: "HearMeOut Video Access", amountCents: Math.round(VIDEO_UPGRADE_PRICE * 100), giftMonths: undefined },
  gift_1_month: { name: "HearMeOut Gift — 1 Month", amountCents: Math.round(GIFT_PRICE_1_MONTH * 100), giftMonths: 1 },
  gift_6_months: { name: "HearMeOut Gift — 6 Months", amountCents: Math.round(GIFT_PRICE_6_MONTHS * 100), giftMonths: 6 },
  gift_12_months: { name: "HearMeOut Gift — 12 Months", amountCents: Math.round(GIFT_PRICE_12_MONTHS * 100), giftMonths: 12 },
} as const;

export type StripeProductKey = keyof typeof STRIPE_PRODUCTS;

export async function getStripePriceId(productKey: StripeProductKey): Promise<string> {
  const stripe = await getUncachableStripeClient();
  const products = await stripe.products.list({ active: true, limit: 100 });
  const stripeProduct = products.data.find(
    (product) => product.metadata.hearmeout_product_key === productKey,
  );
  if (!stripeProduct) throw new Error(`Stripe product is not configured: ${productKey}`);

  const prices = await stripe.prices.list({
    product: stripeProduct.id,
    active: true,
    type: "one_time",
    limit: 100,
  });
  const expectedAmount = STRIPE_PRODUCTS[productKey].amountCents;
  const price = prices.data.find(
    (candidate) =>
      candidate.currency === "usd" &&
      candidate.unit_amount === expectedAmount &&
      !candidate.recurring,
  );
  if (!price) throw new Error(`Stripe price is not configured: ${productKey}`);
  return price.id;
}

export async function getLegacyVoiceStripePrices(rateCentsPerMinute: number): Promise<{
  basePriceId: string;
  meterPriceId: string;
}> {
  if (!Number.isSafeInteger(rateCentsPerMinute) || rateCentsPerMinute <= 0 || rateCentsPerMinute > 100_000) {
    throw new Error("The Legacy Voice usage rate is not configured");
  }
  const stripe = await getUncachableStripeClient();
  const products = await stripe.products.list({ active: true, limit: 100 });

  let baseProduct = products.data.find(product =>
    product.metadata.hearmeout_product_key === "legacy_voice");
  if (!baseProduct) {
    baseProduct = await stripe.products.create({
      name: "Legacy Voice",
      description: "A private memorial voice conversation add-on.",
      metadata: { hearmeout_product_key: "legacy_voice" },
    });
  }

  let usageProduct = products.data.find(product =>
    product.metadata.hearmeout_product_key === "legacy_voice_usage");
  if (!usageProduct) {
    usageProduct = await stripe.products.create({
      name: "Legacy Voice generated audio usage",
      description: "Metered generated voice audio, billed per second at the configured minute rate.",
      metadata: { hearmeout_product_key: "legacy_voice_usage" },
    });
  }

  const basePrices = await stripe.prices.list({ product: baseProduct.id, active: true, type: "recurring", limit: 100 });
  let basePrice = basePrices.data.find(price =>
    price.currency === "usd" &&
    price.unit_amount === 2499 &&
    price.recurring?.interval === "month" &&
    !price.recurring.meter);
  if (!basePrice) {
    basePrice = await stripe.prices.create({
      product: baseProduct.id,
      currency: "usd",
      unit_amount: 2499,
      recurring: { interval: "month" },
      metadata: { hearmeout_product_key: "legacy_voice_base" },
    });
  }

  let meter = (await stripe.billing.meters.list({ limit: 100 })).data.find(
    candidate => candidate.event_name === "legacy_voice_generated_audio_seconds",
  );
  if (!meter) {
    meter = await stripe.billing.meters.create({
      display_name: "Legacy Voice generated audio seconds",
      event_name: "legacy_voice_generated_audio_seconds",
      default_aggregation: { formula: "sum" },
      customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
      value_settings: { event_payload_key: "value" },
    });
  }

  const unitAmountPerSecond = (rateCentsPerMinute / 60).toFixed(6);
  const usagePrices = await stripe.prices.list({ product: usageProduct.id, active: true, type: "recurring", limit: 100 });
  let meterPrice = usagePrices.data.find(price =>
    price.currency === "usd" &&
    Number(price.unit_amount_decimal?.toString()) === Number(unitAmountPerSecond) &&
    price.recurring?.interval === "month" &&
    price.recurring.meter === meter.id);
  if (!meterPrice) {
    meterPrice = await stripe.prices.create({
      product: usageProduct.id,
      currency: "usd",
      unit_amount_decimal: Stripe.Decimal.from(unitAmountPerSecond),
      recurring: { interval: "month", usage_type: "metered", meter: meter.id },
      metadata: {
        hearmeout_product_key: "legacy_voice_usage",
        rate_cents_per_minute: String(rateCentsPerMinute),
      },
    });
  }
  return { basePriceId: basePrice.id, meterPriceId: meterPrice.id };
}

export async function getLegacyVoiceBasePriceId(): Promise<string> {
  const stripe = await getUncachableStripeClient();
  const products = await stripe.products.list({ active: true, limit: 100 });
  let product = products.data.find(candidate =>
    candidate.metadata.hearmeout_product_key === "legacy_voice");
  if (!product) {
    product = await stripe.products.create({
      name: "Legacy Voice",
      description: "A private memorial voice conversation add-on.",
      metadata: { hearmeout_product_key: "legacy_voice" },
    });
  }
  const prices = await stripe.prices.list({ product: product.id, active: true, type: "recurring", limit: 100 });
  let price = prices.data.find(candidate =>
    candidate.currency === "usd" &&
    candidate.unit_amount === 2499 &&
    candidate.recurring?.interval === "month" &&
    !candidate.recurring.meter);
  if (!price) {
    price = await stripe.prices.create({
      product: product.id,
      currency: "usd",
      unit_amount: 2499,
      recurring: { interval: "month" },
      metadata: { hearmeout_product_key: "legacy_voice_base" },
    });
  }
  return price.id;
}