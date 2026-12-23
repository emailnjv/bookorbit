CREATE TABLE "article_publishers" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" text NOT NULL,
	"normalized" text NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "article_rules" (
	"user_id" integer NOT NULL,
	"pattern" text NOT NULL,
	"publisher_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "article_detections" (
	"book_id" integer PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"evidence_key" text NOT NULL,
	"digest" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"state" text NOT NULL,
	"names" text[] DEFAULT '{}' NOT NULL,
	"credit" text,
	"updated" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wallabag_connections" ADD COLUMN "worker_token" text;--> statement-breakpoint
ALTER TABLE "wallabag_connections" ADD COLUMN "paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "saved_html" text;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "lead_image" text;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "publisher_id" integer;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "suggested_publisher" text;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "author_ambiguous" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "job" text DEFAULT 'queued' NOT NULL;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "next_run" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "claim_token" text;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "epub_version" text;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD COLUMN "staged" jsonb;--> statement-breakpoint
ALTER TABLE "article_publishers" ADD CONSTRAINT "article_publishers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_rules" ADD CONSTRAINT "article_rules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_rules" ADD CONSTRAINT "article_rules_publisher_id_article_publishers_id_fk" FOREIGN KEY ("publisher_id") REFERENCES "public"."article_publishers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_detections" ADD CONSTRAINT "article_detections_book_id_wallabag_entries_book_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."wallabag_entries"("book_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "article_detections" ADD CONSTRAINT "article_detections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ap_name" ON "article_publishers" USING btree ("user_id","normalized");--> statement-breakpoint
CREATE UNIQUE INDEX "ar_pattern" ON "article_rules" USING btree ("user_id","pattern");--> statement-breakpoint
CREATE INDEX "article_detections_review_idx" ON "article_detections" USING btree ("user_id","state","book_id");--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD CONSTRAINT "wallabag_entries_publisher_id_article_publishers_id_fk" FOREIGN KEY ("publisher_id") REFERENCES "public"."article_publishers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wallabag_jobs_idx" ON "wallabag_entries" USING btree ("job","next_run","user_id","book_id");