import { getUncachableStripeClient } from "../server/stripeClient";
import { STRIPE_PRODUCTS } from "../server/stripe-products";

async function seedStripeProducts() {
  const stripe = await getUncachableStripeClient();
  const existingProducts = await stripe.products.list({ active: true, limit: 100 });

  for (const [productKey, definition] of Object.entries(STRIPE_PRODUCTS)) {
    const existing = existingProducts.data.find(
      (product) => product.metadata.hearmeout_product_key === productKey,
    );
    const product = existing
      ? await stripe.products.update(existing.id, {
          name: definition.name,
          active: true,
          metadata: { hearmeout_product_key: productKey },
        })
      : await stripe.products.create({
          name: definition.name,
          metadata: { hearmeout_product_key: productKey },
        });

    const prices = await stripe.prices.list({
      product: product.id,
      active: true,
      type: "one_time",
      limit: 100,
    });
    const matchingPrice = prices.data.find(
      (price) =>
        price.currency === "usd" &&
        price.unit_amount === definition.amountCents &&
        !price.recurring,
    );

    if (!matchingPrice) {
      await stripe.prices.create({
        product: product.id,
        currency: "usd",
        unit_amount: definition.amountCents,
      });
    }

    console.log(`${productKey}: ${product.id}`);
  }
}

seedStripeProducts().catch((error) => {
  console.error("Stripe product seed failed:", error);
  process.exitCode = 1;
});