CREATE TABLE "vocabulary_devices" (
	"user_id" integer NOT NULL,
	"device_id" text NOT NULL,
	"generation" integer,
	"blocked" boolean DEFAULT false NOT NULL,
	"last_sync" timestamp with time zone,
	"initial_at" timestamp with time zone,
	"initial_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "vocabulary_devices_user_id_device_id_pk" PRIMARY KEY("user_id","device_id")
);
--> statement-breakpoint
CREATE TABLE "vocabulary_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"term" text NOT NULL,
	"search_form" text NOT NULL,
	"language" text DEFAULT '' NOT NULL,
	"definition" text DEFAULT '' NOT NULL,
	"provider" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"favorite" boolean DEFAULT false NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vocabulary_entries_user_id_id_unique" UNIQUE("user_id","id")
);
--> statement-breakpoint
CREATE TABLE "vocabulary_imports" (
	"generation" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"device_id" text NOT NULL,
	"run_id" text NOT NULL,
	"sequence" integer DEFAULT 0 NOT NULL,
	"digest" text,
	"context" boolean NOT NULL,
	"counters" boolean NOT NULL,
	"inserted" integer DEFAULT 0 NOT NULL,
	"updated" integer DEFAULT 0 NOT NULL,
	"missing" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "vocabulary_imports_user_id_device_id_run_id_unique" UNIQUE("user_id","device_id","run_id")
);
--> statement-breakpoint
CREATE TABLE "vocabulary_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"kind" text NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"selection_id" uuid,
	"request_id" uuid,
	"format" text,
	"total" integer DEFAULT 0 NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"skipped" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "vocabulary_jobs_user_id_id_unique" UNIQUE("user_id","id"),
	CONSTRAINT "vocabulary_jobs_user_id_request_id_unique" UNIQUE("user_id","request_id")
);
--> statement-breakpoint
CREATE TABLE "vocabulary_selection_items" (
	"user_id" integer NOT NULL,
	"selection_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	CONSTRAINT "vocabulary_selection_items_selection_id_entry_id_pk" PRIMARY KEY("selection_id","entry_id")
);
--> statement-breakpoint
CREATE TABLE "vocabulary_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"entry_id" uuid NOT NULL,
	"device_id" text,
	"word" text NOT NULL,
	"source_title" text,
	"selected_text" text,
	"before_text" text,
	"after_text" text,
	"counter" integer,
	"reported_at" timestamp with time zone,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"present" boolean DEFAULT true NOT NULL,
	"missing_run" integer,
	"book_id" integer,
	"matched_title" text,
	"rejected" boolean DEFAULT false NOT NULL,
	CONSTRAINT "vocab_device_word" UNIQUE("user_id","device_id","word")
);
--> statement-breakpoint
ALTER TABLE "vocabulary_devices" ADD CONSTRAINT "vocabulary_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD CONSTRAINT "vocabulary_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_imports" ADD CONSTRAINT "vocabulary_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_jobs" ADD CONSTRAINT "vocabulary_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_selection_items" ADD CONSTRAINT "vocabulary_selection_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_selection_items" ADD CONSTRAINT "vocabulary_selection_items_user_id_selection_id_vocabulary_jobs_user_id_id_fk" FOREIGN KEY ("user_id","selection_id") REFERENCES "public"."vocabulary_jobs"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_sources" ADD CONSTRAINT "vocabulary_sources_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_sources" ADD CONSTRAINT "vocabulary_sources_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_sources" ADD CONSTRAINT "vocabulary_sources_user_id_entry_id_vocabulary_entries_user_id_id_fk" FOREIGN KEY ("user_id","entry_id") REFERENCES "public"."vocabulary_entries"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vocab_term_idx" ON "vocabulary_entries" USING btree ("user_id","search_form","language");--> statement-breakpoint
CREATE INDEX "vocab_added_idx" ON "vocabulary_entries" USING btree ("user_id","archived","first_seen_at","id");--> statement-breakpoint
CREATE INDEX "vocab_updated_idx" ON "vocabulary_entries" USING btree ("user_id","updated_at","id");--> statement-breakpoint
CREATE INDEX "vocab_tags_idx" ON "vocabulary_entries" USING gin ("tags");--> statement-breakpoint
CREATE INDEX "vocab_import_expiry_idx" ON "vocabulary_imports" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "vocab_job_expiry_idx" ON "vocabulary_jobs" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "vocab_source_entry_idx" ON "vocabulary_sources" USING btree ("user_id","entry_id");--> statement-breakpoint
CREATE INDEX "vocab_source_book_idx" ON "vocabulary_sources" USING btree ("user_id","book_id");--> statement-breakpoint
CREATE INDEX "vocab_missing_idx" ON "vocabulary_sources" USING btree ("user_id","missing_run");