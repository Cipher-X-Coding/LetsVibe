CREATE TABLE "cheques" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"amount" numeric(20, 4) NOT NULL,
	"currency" text NOT NULL,
	"party" text NOT NULL,
	"number" text DEFAULT '' NOT NULL,
	"issued" date NOT NULL,
	"due" date NOT NULL,
	"kind" text,
	"cost" numeric(20, 4),
	"status" text DEFAULT 'pending' NOT NULL,
	"status_on" date,
	"spent_to" text,
	"spent_kind" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cheques_workspace" ON "cheques" USING btree ("workspace_id");