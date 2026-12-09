ALTER TABLE "recordings" ADD COLUMN "transcript_segments" jsonb;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "transcript_original" text;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "transcript_edited" text;--> statement-breakpoint
ALTER TABLE "recordings" ADD COLUMN "transcript_edited_at" timestamp;