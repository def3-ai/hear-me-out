DO $$ BEGIN
  CREATE TYPE "public"."memoir_format" AS ENUM('pdf', 'docx');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "memoir_exports" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" varchar NOT NULL,
	"format" "memoir_format" NOT NULL,
	"recording_ids" integer[] NOT NULL,
	"recording_count" integer NOT NULL,
	"include_summary" boolean DEFAULT true NOT NULL,
	"include_cover" boolean DEFAULT true NOT NULL,
	"generated_at" timestamp DEFAULT now() NOT NULL
);
