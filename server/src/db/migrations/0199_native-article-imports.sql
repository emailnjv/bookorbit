CREATE TABLE "report_cleanup" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"book_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_defaults" (
	"issue_id" integer PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"edition" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"body" text,
	"source_url" text,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_editions" (
	"book_id" integer PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"issue_id" integer NOT NULL,
	"edition" integer NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text NOT NULL,
	"source_url" text,
	"title" text NOT NULL,
	"format" text NOT NULL,
	"body" text NOT NULL,
	"digest" text NOT NULL,
	"warnings" text[] DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"next_run" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"claim_token" uuid,
	"favorite" boolean DEFAULT false NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"favorite_version" integer DEFAULT 0 NOT NULL,
	"archived_version" integer DEFAULT 0 NOT NULL,
	"favorite_updated_at" timestamp with time zone,
	"archived_updated_at" timestamp with time zone,
	CONSTRAINT "report_editions_user_id_issue_id_edition_unique" UNIQUE("user_id","issue_id","edition"),
	CONSTRAINT "report_editions_issue_id_digest_unique" UNIQUE("issue_id","digest"),
	CONSTRAINT "report_editions_user_id_book_id_unique" UNIQUE("user_id","book_id")
);
--> statement-breakpoint
CREATE TABLE "report_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"integration" integer NOT NULL,
	"delivery_id" text NOT NULL,
	"book_id" integer NOT NULL,
	"digest" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_imports_user_id_integration_delivery_id_unique" UNIQUE("user_id","integration","delivery_id")
);
--> statement-breakpoint
CREATE TABLE "report_issues" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"series_key" text,
	"issue_date" date,
	"editions" integer DEFAULT 0 NOT NULL,
	"restore_barrier" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "report_issues_user_id_id_unique" UNIQUE("user_id","id"),
	CONSTRAINT "report_issues_user_id_series_key_issue_date_unique" UNIQUE("user_id","series_key","issue_date")
);
--> statement-breakpoint
CREATE TABLE "report_libraries" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"library_id" integer NOT NULL,
	"folder_id" integer NOT NULL,
	CONSTRAINT "report_libraries_library_id_unique" UNIQUE("library_id")
);
--> statement-breakpoint
CREATE TABLE "report_restores" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"issue_id" integer NOT NULL,
	"edition" integer NOT NULL,
	"restored_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_series" (
	"user_id" integer NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "report_series_user_id_key_pk" PRIMARY KEY("user_id","key")
);
--> statement-breakpoint
CREATE TABLE "report_tokens" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"name" text NOT NULL,
	"digest" text NOT NULL,
	"series_key" text,
	"create_series" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "report_tokens_digest_unique" UNIQUE("digest")
);
--> statement-breakpoint
ALTER TABLE "report_cleanup" ADD CONSTRAINT "report_cleanup_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_defaults" ADD CONSTRAINT "report_defaults_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_defaults" ADD CONSTRAINT "report_defaults_user_id_issue_id_edition_report_editions_user_id_issue_id_edition_fk" FOREIGN KEY ("user_id","issue_id","edition") REFERENCES "public"."report_editions"("user_id","issue_id","edition") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_drafts" ADD CONSTRAINT "report_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_editions" ADD CONSTRAINT "report_editions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_editions" ADD CONSTRAINT "report_editions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_editions" ADD CONSTRAINT "report_editions_user_id_issue_id_report_issues_user_id_id_fk" FOREIGN KEY ("user_id","issue_id") REFERENCES "public"."report_issues"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_imports" ADD CONSTRAINT "report_imports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_imports" ADD CONSTRAINT "report_imports_user_id_book_id_report_editions_user_id_book_id_fk" FOREIGN KEY ("user_id","book_id") REFERENCES "public"."report_editions"("user_id","book_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_issues" ADD CONSTRAINT "report_issues_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_issues" ADD CONSTRAINT "report_issues_user_id_series_key_report_series_user_id_key_fk" FOREIGN KEY ("user_id","series_key") REFERENCES "public"."report_series"("user_id","key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_libraries" ADD CONSTRAINT "report_libraries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_libraries" ADD CONSTRAINT "report_libraries_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_libraries" ADD CONSTRAINT "report_libraries_folder_id_library_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."library_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_restores" ADD CONSTRAINT "report_restores_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_restores" ADD CONSTRAINT "report_restores_user_id_issue_id_edition_report_editions_user_id_issue_id_edition_fk" FOREIGN KEY ("user_id","issue_id","edition") REFERENCES "public"."report_editions"("user_id","issue_id","edition") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_series" ADD CONSTRAINT "report_series_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_tokens" ADD CONSTRAINT "report_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_tokens" ADD CONSTRAINT "report_tokens_user_id_series_key_report_series_user_id_key_fk" FOREIGN KEY ("user_id","series_key") REFERENCES "public"."report_series"("user_id","key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_drafts_expiry" ON "report_drafts" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "report_jobs" ON "report_editions" USING btree ("status","next_run","book_id");--> statement-breakpoint
CREATE INDEX "report_receipt_rate" ON "report_imports" USING btree ("user_id","received_at");--> statement-breakpoint
CREATE INDEX "report_receipt_book" ON "report_imports" USING btree ("user_id","book_id","received_at");--> statement-breakpoint
CREATE INDEX "report_token_owner" ON "report_tokens" USING btree ("user_id");