import Stripe from "stripe";
import { getStripeSync } from "./stripeClient";
import { fulfillStripeCheckoutSession } from "./stripe-payments";
import { processLegacyVoiceStripeEvent } from "./legacy-voice-billing";

export class WebhookHandlers {
  static async processWebhook(payload: Buffer, signature: string): Promise<Stripe.Event> {
    if (!Buffer.isBuffer(payload)) throw new Error("Stripe webhook payload must be a Buffer");
    const sync = await getStripeSync();
    await sync.processWebhook(payload, signature);
    const event = JSON.parse(payload.toString("utf8")) as Stripe.Event;
    const handledLegacyVoice = await processLegacyVoiceStripeEvent(event);
    if (event.type === "checkout.session.completed") {
      if (!handledLegacyVoice) {
        await fulfillStripeCheckoutSession(event.data.object as Stripe.Checkout.Session);
      }
    }
    return event;
  }
}