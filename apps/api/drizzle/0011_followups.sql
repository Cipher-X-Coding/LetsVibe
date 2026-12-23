CREATE TABLE "followups" (
	"store_id" uuid NOT NULL,
	"person" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"user_id" uuid,
	"note" text DEFAULT '' NOT NULL,
	CONSTRAINT "followups_store_id_person_pk" PRIMARY KEY("store_id","person")
);
--> statement-breakpoint
ALTER TABLE "followups" ADD CONSTRAINT "followups_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followups" ADD CONSTRAINT "followups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;