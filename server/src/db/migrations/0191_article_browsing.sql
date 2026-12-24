CREATE TABLE "article_selection_items" (
	"selection_id" uuid NOT NULL,
	"book_id" integer NOT NULL,
	CONSTRAINT "article_selection_items_selection_id_book_id_pk" PRIMARY KEY("selection_id","book_id")
);
--> statement-breakpoint
CREATE TABLE "article_selections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"filters" jsonb NOT NULL,
	"change" jsonb,
	"expires" timestamp with time zone NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"after_id" integer DEFAULT 0 NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"succeeded" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "reading_minutes" integer;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "first_page" text;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "preview_version" text;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "generated_cover_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "preview_retry_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "article_selection_items" ADD CONSTRAINT "article_selection_items_selection_id_article_selections_id_fk" FOREIGN KEY ("selection_id") REFERENCES "public"."article_selections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_selections" ADD CONSTRAINT "article_selections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "article_selections_expiry" ON "article_selections" USING btree ("expires");--> statement-breakpoint
CREATE INDEX "article_selections_owner" ON "article_selections" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "wallabag_minutes_idx" ON "wallabag_entries" USING btree ("user_id","reading_minutes","book_id");--> statement-breakpoint
CREATE INDEX "wallabag_preview_idx" ON "wallabag_entries" USING btree ("preview_retry_at","book_id");