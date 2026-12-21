ALTER TABLE "wallabag_connections" ADD COLUMN "checkpoint" jsonb;--> statement-breakpoint
CREATE INDEX "wallabag_titles_idx" ON "wallabag_entries" USING gin ("title" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "wallabag_tags_idx" ON "wallabag_entries" USING gin ("tags");