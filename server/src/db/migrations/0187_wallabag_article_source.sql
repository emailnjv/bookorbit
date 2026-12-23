ALTER TABLE "wallabag_connections" ADD COLUMN "metadata_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "source" jsonb;