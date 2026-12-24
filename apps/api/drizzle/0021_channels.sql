ALTER TABLE "cheques" ADD COLUMN "channel" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "channel" text DEFAULT '' NOT NULL;