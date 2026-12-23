ALTER TABLE "followups" DROP CONSTRAINT "followups_store_id_person_pk";--> statement-breakpoint
ALTER TABLE "followups" ADD CONSTRAINT "followups_store_id_person_at_pk" PRIMARY KEY("store_id","person","at");--> statement-breakpoint
ALTER TABLE "followups" ADD COLUMN "source" text DEFAULT 'order' NOT NULL;