CREATE TYPE "public"."user_role" AS ENUM('user', 'superAdmin');--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD COLUMN "features_content" text;--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD COLUMN "benefits_content" text;--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD COLUMN "case_study_content" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "role" "user_role" DEFAULT 'user' NOT NULL;