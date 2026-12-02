ALTER TABLE "positions" ADD COLUMN "side" text DEFAULT 'long' NOT NULL;--> statement-breakpoint
ALTER TABLE "races" ADD COLUMN "draft_bank_seconds" integer DEFAULT 600 NOT NULL;--> statement-breakpoint
ALTER TABLE "races" ADD COLUMN "overtime_shot_seconds" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "races" ADD COLUMN "draft_clock" jsonb;