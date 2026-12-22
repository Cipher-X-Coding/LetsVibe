CREATE TABLE "connect_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"store_id" uuid NOT NULL,
	"order_id" bigint NOT NULL,
	"item_id" bigint NOT NULL,
	"product_id" bigint NOT NULL,
	"variation_id" bigint NOT NULL,
	"name" text NOT NULL,
	"quantity" numeric(14, 4) NOT NULL,
	"total" numeric(20, 4) NOT NULL,
	"tax" numeric(20, 4) NOT NULL,
	"categories" jsonb NOT NULL,
	CONSTRAINT "order_items_store_id_order_id_item_id_pk" PRIMARY KEY("store_id","order_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"store_id" uuid NOT NULL,
	"order_id" bigint NOT NULL,
	"snapshot_at" bigint NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"number" text NOT NULL,
	"status" text NOT NULL,
	"currency" text NOT NULL,
	"total" numeric(20, 4) NOT NULL,
	"total_tax" numeric(20, 4) NOT NULL,
	"shipping_total" numeric(20, 4) NOT NULL,
	"shipping_tax" numeric(20, 4) NOT NULL,
	"discount_total" numeric(20, 4) NOT NULL,
	"fee_total" numeric(20, 4) NOT NULL,
	"payment_method" text NOT NULL,
	"shipping_method" text NOT NULL,
	"province" text NOT NULL,
	"city" text NOT NULL,
	"customer_key" text NOT NULL,
	"customer" jsonb,
	"coupons" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	CONSTRAINT "orders_store_id_order_id_pk" PRIMARY KEY("store_id","order_id")
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"store_id" uuid NOT NULL,
	"order_id" bigint NOT NULL,
	"refund_id" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"total" numeric(20, 4) NOT NULL,
	"tax" numeric(20, 4) NOT NULL,
	"shipping" numeric(20, 4) NOT NULL,
	"items" jsonb NOT NULL,
	CONSTRAINT "refunds_store_id_refund_id_pk" PRIMARY KEY("store_id","refund_id")
);
--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "secret" text;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "currency" text DEFAULT 'IRT' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "timezone" text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "pii_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "pending" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "import_total" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "import_done" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "last_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "connect_codes" ADD CONSTRAINT "connect_codes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_store_id_order_id_orders_store_id_order_id_fk" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."orders"("store_id","order_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_store_id_order_id_orders_store_id_order_id_fk" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."orders"("store_id","order_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_sale_date" ON "orders" USING btree ("store_id",coalesce("paid_at", "created_at"));--> statement-breakpoint
CREATE INDEX "refunds_date" ON "refunds" USING btree ("store_id","created_at");--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_workspace_url" UNIQUE("workspace_id","url");