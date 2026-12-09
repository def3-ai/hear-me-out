/**
 * Simulated hosted Stripe checkout boundary; never connects to Stripe or Replit.
 * Actual product selection and fulfillment logic remain in the app bundle.
 */
import crypto from "node:crypto";
import Stripe from "stripe";
import { WebhookHandlers } from "../../server/webhookHandlers";
import type { Express } from "express";
import { STRIPE_PRODUCTS } from "../../server/stripe-products";

const sessions = new Map<string, any>();
const webhookSecret = "whsec_public_synthetic_fixture";
const signingClient = new Stripe("sk_test_public_synthetic_fixture");
let stripeReady = true;

export const STRIPE_NOT_READY_MESSAGE =
  "Payments are temporarily unavailable while the Stripe connection is being set up. Please try again shortly.";

export function isStripeReady(): boolean {
  return stripeReady;
}

export function setStripeReady(ready: boolean): void {
  stripeReady = ready;
}

export async function getStripeSync() {
  return { processWebhook: async (payload: Buffer, signature: string) =>
    signingClient.webhooks.constructEvent(payload, signature, webhookSecret) };
}
export async function getUncachableStripeClient() {
  return {
    products: { list: async () => ({ data: Object.keys(STRIPE_PRODUCTS).map(key => ({
      id: `prod_test_${key}`, metadata: { hearmeout_product_key: key },
    })) }) },
    prices: { list: async ({ product }: { product: string }) => {
      const key = product.replace("prod_test_", "") as keyof typeof STRIPE_PRODUCTS;
      return { data: [{ id: `price_test_${key}`, currency: "usd",
        unit_amount: STRIPE_PRODUCTS[key].amountCents, recurring: null }] };
    } },
    checkout: { sessions: {
      create: async (options: any) => {
        const id = `cs_test_${crypto.randomBytes(12).toString("hex")}`;
        const key = options.metadata.productKey as keyof typeof STRIPE_PRODUCTS;
        const expectedPrice = `price_test_${key}`;
        if (options.line_items[0].price !== expectedPrice) throw new Error("Unexpected checkout price");
        const session = {
          id, metadata: options.metadata, payment_status: "unpaid",
          amount_total: STRIPE_PRODUCTS[key].amountCents, currency: "usd",
          customer_email: options.customer_email,
          success_url: options.success_url, cancel_url: options.cancel_url,
          url: `http://127.0.0.1:5117/__checkout/${id}`,
        };
        sessions.set(id, session);
        return session;
      },
      retrieve: async (id: string) => {
        const session = sessions.get(id);
        if (!session) throw new Error("Unknown synthetic Stripe session");
        return session;
      },
    } },
  };
}

export function installTestCheckout(app: Express) {
  globalThis.fetch = async () => { throw new Error("External network forbidden in test server"); };
  app.post("/__checkout/test/stripe-readiness", (req, res) => {
    if (typeof req.body?.ready !== "boolean") return res.sendStatus(400);
    setStripeReady(req.body.ready);
    return res.sendStatus(204);
  });
  app.get("/__checkout/:id", (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) return res.sendStatus(404);
    res.type("html").send(`<h1>Synthetic Stripe checkout</h1>
      <p>${session.metadata.productKey}</p>
      <form method="post" action="/__checkout/${session.id}/complete"><button>Complete test payment</button></form>
      <a href="/__checkout/${session.id}/cancel">Cancel payment</a>`);
  });
  app.post("/__checkout/:id/complete", (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) return res.sendStatus(404);
    session.payment_status = "paid";
    res.redirect(session.success_url.replace("{CHECKOUT_SESSION_ID}", session.id));
  });
  app.get("/__checkout/:id/cancel", (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) return res.sendStatus(404);
    res.redirect(session.cancel_url);
  });
  // Explicitly test-only provider state: lets contract tests inject malformed
  // paid sessions without replacing the app's validation or grant responses.
  app.patch("/__checkout/:id", (req, res) => {
    const session = sessions.get(req.params.id);
    if (!session) return res.sendStatus(404);
    for (const key of ["payment_status", "amount_total", "currency"]) {
      if (key in req.body) session[key] = req.body[key];
    }
    res.json({ ok: true });
  });
  app.post("/__checkout/:id/webhook", async (req, res, next) => {
    try {
      const session = sessions.get(req.params.id);
      if (!session) return res.sendStatus(404);
      const payload = JSON.stringify({ type: "checkout.session.completed", data: { object: session } });
      const signature = signingClient.webhooks.generateTestHeaderString({ payload, secret: webhookSecret });
      await WebhookHandlers.processWebhook(Buffer.from(payload), signature);
      res.json({ received: true });
    } catch (error) { next(error); }
  });
}
