CREATE TABLE "workspace_people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_people_workspace_user" UNIQUE("workspace_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "invites" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "default_channel" text;--> statement-breakpoint
ALTER TABLE "workspace_people" ADD CONSTRAINT "workspace_people_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_people" ADD CONSTRAINT "workspace_people_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_people_workspace" ON "workspace_people" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_person_id_workspace_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."workspace_people"("id") ON DELETE set null ON UPDATE no action;