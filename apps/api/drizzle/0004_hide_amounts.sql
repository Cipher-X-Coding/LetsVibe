ALTER TABLE "invites" ADD COLUMN "hide_amounts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN "hide_amounts" boolean DEFAULT false NOT NULL;