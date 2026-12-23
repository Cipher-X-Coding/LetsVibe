ALTER TABLE "order_items" ADD COLUMN "unit_cost" numeric(20, 4);--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "cost_estimated" boolean DEFAULT false NOT NULL;