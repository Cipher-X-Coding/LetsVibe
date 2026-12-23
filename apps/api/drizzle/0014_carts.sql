CREATE TABLE "carts" (
	"store_id" uuid NOT NULL,
	"key" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"total" numeric(20, 4) NOT NULL,
	"items" jsonb NOT NULL,
	CONSTRAINT "carts_store_id_key_pk" PRIMARY KEY("store_id","key")
);
--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "carts_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "anonymous_carts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "carts" ADD CONSTRAINT "carts_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;