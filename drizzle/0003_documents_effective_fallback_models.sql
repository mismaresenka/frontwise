ALTER TABLE "app_settings" ADD COLUMN "fallback_models" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "effective_date" date;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "superseded" boolean DEFAULT false NOT NULL;