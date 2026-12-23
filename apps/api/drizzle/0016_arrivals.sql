CREATE TABLE "arrivals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" bigint NOT NULL,
	"variation_id" bigint NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"received" numeric(14, 4) NOT NULL,
	"before" numeric(14, 4) NOT NULL,
	"manual" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stock" ADD COLUMN "held" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "arrivals_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "arrivals" ADD CONSTRAINT "arrivals_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "arrivals_item" ON "arrivals" USING btree ("store_id","product_id","variation_id");