DROP TABLE IF EXISTS "paypal_order_intents";
DROP TABLE IF EXISTS "redeemed_paypal_orders";

ALTER TABLE IF EXISTS "subscriptions"
  DROP COLUMN IF EXISTS "paypal_subscription_id",
  DROP COLUMN IF EXISTS "paypal_video_subscription_id";

ALTER TABLE IF EXISTS "gifts"
  DROP COLUMN IF EXISTS "paypal_order_id";

CREATE TABLE IF NOT EXISTS "stripe_payment_records" (
  "id" serial PRIMARY KEY NOT NULL,
  "session_id" varchar(255) NOT NULL UNIQUE,
  "user_id" varchar NOT NULL,
  "product_key" varchar(32) NOT NULL,
  "amount_cents" integer NOT NULL,
  "currency" varchar(3) NOT NULL,
  "gift_months" integer,
  "recipient_email" varchar(255),
  "fulfilled_at" timestamp DEFAULT now() NOT NULL
);