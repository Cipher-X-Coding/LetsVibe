CREATE TABLE "occasions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"key" text,
	"year" integer,
	"name" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	CONSTRAINT "occasions_override" UNIQUE("workspace_id","key","year")
);
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "product_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "display_unit" text DEFAULT 'IRT' NOT NULL;--> statement-breakpoint
ALTER TABLE "occasions" ADD CONSTRAINT "occasions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;