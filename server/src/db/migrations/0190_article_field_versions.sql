ALTER TABLE "wallabag_entries" ADD COLUMN "favorite_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "archived_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "favorite_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "archived_updated_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "wallabag_favorite_idx" ON "wallabag_entries" USING btree ("user_id","favorite","book_id");--> statement-breakpoint
CREATE INDEX "wallabag_archived_idx" ON "wallabag_entries" USING btree ("user_id","archived","book_id");