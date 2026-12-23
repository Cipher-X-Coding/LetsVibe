CREATE TABLE "stock" (
	"store_id" uuid NOT NULL,
	"product_id" bigint NOT NULL,
	"variation_id" bigint NOT NULL,
	"product_name" text NOT NULL,
	"name" text NOT NULL,
	"quantity" numeric(14, 4),
	"status" text NOT NULL,
	"snapshot_at" bigint NOT NULL,
	CONSTRAINT "stock_store_id_product_id_variation_id_pk" PRIMARY KEY("store_id","product_id","variation_id")
);
--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "stock_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock" ADD CONSTRAINT "stock_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;