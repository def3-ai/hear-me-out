CREATE TABLE "redeemed_paypal_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" varchar(255) NOT NULL,
	"user_id" varchar NOT NULL,
	"redeemed_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "redeemed_paypal_orders_order_id_unique" UNIQUE("order_id")
);
