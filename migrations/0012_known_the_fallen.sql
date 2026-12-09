CREATE TYPE "public"."gift_status" AS ENUM('pending', 'sent', 'redeemed', 'expired');--> statement-breakpoint
CREATE TABLE "gifts" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" varchar(32) NOT NULL,
	"months" integer NOT NULL,
	"purchaser_id" varchar NOT NULL,
	"recipient_email" varchar(255),
	"redeemed_by" varchar,
	"status" "gift_status" DEFAULT 'pending' NOT NULL,
	"paypal_order_id" varchar(255),
	"purchased_at" timestamp DEFAULT now() NOT NULL,
	"redeemed_at" timestamp,
	"expires_at" timestamp,
	CONSTRAINT "gifts_code_unique" UNIQUE("code")
);
