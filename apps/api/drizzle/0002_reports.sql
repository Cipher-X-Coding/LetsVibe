ALTER TABLE "stores" ADD COLUMN "sale_statuses" text[] DEFAULT '{"processing","completed"}' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "display_unit" text;