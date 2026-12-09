CREATE TABLE "narratives" (
	"id" serial PRIMARY KEY NOT NULL,
	"owner_id" varchar NOT NULL,
	"title" varchar(255) NOT NULL,
	"content" text,
	"recording_ids" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "ai_title" text;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "ai_summary" text;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "speaker_map" jsonb;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "entities" jsonb;