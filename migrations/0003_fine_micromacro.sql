CREATE TYPE "public"."document_type" AS ENUM('wireframe', 'brand_standards', 'sow');--> statement-breakpoint
CREATE TABLE "document_downloads" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_type" "document_type" NOT NULL,
	"generated_at" timestamp DEFAULT now() NOT NULL,
	"generated_by" varchar NOT NULL
);
