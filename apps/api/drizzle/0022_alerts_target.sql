ALTER TABLE "stores" ADD COLUMN "alerts" jsonb DEFAULT '{"off":[],"delayedDays":3}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "monthly_target" jsonb;