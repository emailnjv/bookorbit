CREATE TABLE "annotation_xpointer_failures" (
	"annotation_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"book_file_id" integer NOT NULL,
	"annotation_version" integer NOT NULL,
	"converter_version" integer NOT NULL,
	"retry_after" timestamp with time zone NOT NULL,
	CONSTRAINT "annotation_xpointer_failures_annotation_id_book_file_id_pk" PRIMARY KEY("annotation_id","book_file_id")
);
--> statement-breakpoint
CREATE TABLE "audiobook_up_next_items" (
	"user_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"position" integer NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audiobook_up_next_items_user_id_book_id_pk" PRIMARY KEY("user_id","book_id")
);
--> statement-breakpoint
CREATE TABLE "reading_session_deletions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"session_id" varchar(64) NOT NULL,
	"source" varchar(10),
	"source_device_key" varchar(128),
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"duration_seconds" integer NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_channel_codes" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"channel_id" integer,
	"kind" varchar(20) NOT NULL,
	"code_hash" varchar(64) NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_channel_codes_kind_chk" CHECK ("notification_channel_codes"."kind" in ('email', 'telegram')),
	CONSTRAINT "notification_channel_codes_tries_chk" CHECK ("notification_channel_codes"."tries" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notification_channels" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer,
	"service" varchar(20) NOT NULL,
	"name" varchar(100) NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secrets_enc" text,
	"base_channel_id" integer,
	"uses_shared" boolean DEFAULT false NOT NULL,
	"open_to_readers" boolean DEFAULT false NOT NULL,
	"reader_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"events" jsonb NOT NULL,
	"hide_details" boolean DEFAULT false NOT NULL,
	"locale" varchar(16),
	"body_template" text,
	"status" varchar(12) DEFAULT 'active' NOT NULL,
	"confirmed" boolean DEFAULT true NOT NULL,
	"pause_reason" varchar(40),
	"paused_at" timestamp with time zone,
	"failing_since" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	"failed_tries" integer DEFAULT 0 NOT NULL,
	"rejected_in_a_row" integer DEFAULT 0 NOT NULL,
	"lease_owner" varchar(64),
	"lease_until" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"session_id" integer,
	"endpoint_hash" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_channels_service_chk" CHECK ("notification_channels"."service" in ('webhook', 'ntfy', 'discord', 'pushover', 'apprise', 'telegram', 'email', 'web_push')),
	CONSTRAINT "notification_channels_status_chk" CHECK ("notification_channels"."status" in ('active', 'off', 'paused', 'unconfirmed')),
	CONSTRAINT "notification_channels_confirmed_chk" CHECK (case "notification_channels"."status" when 'active' then "notification_channels"."confirmed" when 'unconfirmed' then not "notification_channels"."confirmed" else true end),
	CONSTRAINT "notification_channels_web_push_personal_chk" CHECK ("notification_channels"."service" <> 'web_push' or "notification_channels"."user_id" is not null),
	CONSTRAINT "notification_channels_uses_shared_personal_chk" CHECK (not "notification_channels"."uses_shared" or "notification_channels"."user_id" is not null),
	CONSTRAINT "notification_channels_open_to_readers_shared_chk" CHECK (not "notification_channels"."open_to_readers" or "notification_channels"."user_id" is null),
	CONSTRAINT "notification_channels_counts_nonnegative_chk" CHECK ("notification_channels"."failed_tries" >= 0 and "notification_channels"."rejected_in_a_row" >= 0 and "notification_channels"."skipped_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" integer NOT NULL,
	"event" varchar(60) NOT NULL,
	"facts" jsonb NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"group_key" varchar(160),
	"recipient" varchar(320),
	"audience" jsonb,
	"status" varchar(12) DEFAULT 'waiting' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"response_status" integer,
	"error_code" varchar(40),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "notification_deliveries_status_chk" CHECK ("notification_deliveries"."status" in ('waiting', 'sending', 'delivered', 'failed', 'dropped')),
	CONSTRAINT "notification_deliveries_counts_chk" CHECK ("notification_deliveries"."count" >= 1 and "notification_deliveries"."tries" >= 0)
);
--> statement-breakpoint
CREATE TABLE "genre_blocks" (
	"token" varchar(200) PRIMARY KEY NOT NULL,
	"books_changed" integer DEFAULT 0 NOT NULL,
	"blocked_by" integer,
	"blocked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "name_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" varchar(50) NOT NULL,
	"from_name" varchar(500) NOT NULL,
	"from_key" varchar(500) NOT NULL,
	"to_names" text[] NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "name_rules_kind_from_key_unique" UNIQUE("kind","from_key")
);
--> statement-breakpoint
CREATE TABLE "name_undos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" varchar(50) NOT NULL,
	"user_id" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "read_aloud_alignment_audio_files" (
	"alignment_id" integer NOT NULL,
	"position" integer NOT NULL,
	"audio_file_id" integer NOT NULL,
	"file_hash" varchar(32) NOT NULL,
	"duration_seconds" double precision NOT NULL,
	CONSTRAINT "read_aloud_alignment_audio_files_alignment_id_position_pk" PRIMARY KEY("alignment_id","position")
);
--> statement-breakpoint
CREATE TABLE "read_aloud_alignments" (
	"id" serial PRIMARY KEY NOT NULL,
	"epub_file_id" integer NOT NULL,
	"epub_hash" varchar(32) NOT NULL,
	"job_id" uuid,
	"audio_file_count" integer NOT NULL,
	"chapters" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "read_aloud_alignments_audio_file_count_chk" CHECK ("read_aloud_alignments"."audio_file_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "discovery_dismissals" (
	"user_id" integer NOT NULL,
	"work_hash" varchar(64) NOT NULL,
	"reason" varchar(8) DEFAULT 'hidden' NOT NULL,
	"work" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_dismissals_user_id_work_hash_pk" PRIMARY KEY("user_id","work_hash")
);
--> statement-breakpoint
CREATE TABLE "discovery_mutes" (
	"user_id" integer NOT NULL,
	"kind" varchar(8) NOT NULL,
	"key" varchar(500) NOT NULL,
	"name" varchar(500) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_mutes_user_id_kind_key_pk" PRIMARY KEY("user_id","kind","key")
);
--> statement-breakpoint
CREATE TABLE "discovery_saved" (
	"user_id" integer NOT NULL,
	"work_hash" varchar(64) NOT NULL,
	"work" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_saved_user_id_work_hash_pk" PRIMARY KEY("user_id","work_hash")
);
--> statement-breakpoint
CREATE TABLE "discovery_seed_exclusions" (
	"user_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_seed_exclusions_user_id_book_id_pk" PRIMARY KEY("user_id","book_id")
);
--> statement-breakpoint
ALTER TABLE "bulk_runs" DROP CONSTRAINT "bulk_runs_kind_chk";--> statement-breakpoint
ALTER TABLE "book_metadata" DROP CONSTRAINT "book_metadata_original_published_year_range_chk";--> statement-breakpoint
ALTER TABLE "provider_metadata_cache" DROP CONSTRAINT "provider_metadata_cache_namespace_chk";--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "sort_name" varchar(600);--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "sort_name_source" varchar(8) DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "sort_name_rules_version" integer;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "name_key" text GENERATED ALWAYS AS (public.bookorbit_natural_key_v1(name)) STORED;--> statement-breakpoint
ALTER TABLE "book_series" ADD COLUMN "sort_name_key" text GENERATED ALWAYS AS (public.bookorbit_natural_key_v1(COALESCE(sort_name, name))) STORED;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "sort_title" varchar(1100);--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "sort_title_source" varchar(8) DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "sort_title_rules_version" integer;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "title_key" text GENERATED ALWAYS AS (public.bookorbit_natural_key_v1(title)) STORED;--> statement-breakpoint
ALTER TABLE "book_metadata" ADD COLUMN "sort_title_key" text GENERATED ALWAYS AS (public.bookorbit_natural_key_v1(COALESCE(sort_title, title))) STORED;--> statement-breakpoint
ALTER TABLE "audiobook_progress" ADD COLUMN "client_kind" text;--> statement-breakpoint
ALTER TABLE "reading_attempts" ADD COLUMN "start_inferred" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reading_progress" ADD COLUMN "saved_from" varchar(100);--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD COLUMN "original_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD COLUMN "original_ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD COLUMN "original_duration_seconds" integer;--> statement-breakpoint
ALTER TABLE "book_dock_files" ADD COLUMN "unfinished_reads" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "book_requests" ADD COLUMN "narrator" varchar(255);--> statement-breakpoint
ALTER TABLE "ai_jobs" ADD COLUMN "stalled_runs" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "annotation_xpointer_failures" ADD CONSTRAINT "annotation_xpointer_failures_annotation_id_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "public"."annotations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_xpointer_failures" ADD CONSTRAINT "annotation_xpointer_failures_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotation_xpointer_failures" ADD CONSTRAINT "annotation_xpointer_failures_book_file_id_book_files_id_fk" FOREIGN KEY ("book_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_up_next_items" ADD CONSTRAINT "audiobook_up_next_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_up_next_items" ADD CONSTRAINT "audiobook_up_next_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_session_deletions" ADD CONSTRAINT "reading_session_deletions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_session_deletions" ADD CONSTRAINT "reading_session_deletions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_channel_codes" ADD CONSTRAINT "notification_channel_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_channel_codes" ADD CONSTRAINT "notification_channel_codes_channel_id_notification_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."notification_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_base_channel_id_notification_channels_id_fk" FOREIGN KEY ("base_channel_id") REFERENCES "public"."notification_channels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_channels" ADD CONSTRAINT "notification_channels_session_id_auth_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_channel_id_notification_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."notification_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "genre_blocks" ADD CONSTRAINT "genre_blocks_blocked_by_users_id_fk" FOREIGN KEY ("blocked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "name_rules" ADD CONSTRAINT "name_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "name_undos" ADD CONSTRAINT "name_undos_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_aloud_alignment_audio_files" ADD CONSTRAINT "read_aloud_alignment_audio_files_alignment_id_read_aloud_alignments_id_fk" FOREIGN KEY ("alignment_id") REFERENCES "public"."read_aloud_alignments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_aloud_alignment_audio_files" ADD CONSTRAINT "read_aloud_alignment_audio_files_audio_file_id_book_files_id_fk" FOREIGN KEY ("audio_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_aloud_alignments" ADD CONSTRAINT "read_aloud_alignments_epub_file_id_book_files_id_fk" FOREIGN KEY ("epub_file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "read_aloud_alignments" ADD CONSTRAINT "read_aloud_alignments_job_id_read_aloud_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."read_aloud_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_dismissals" ADD CONSTRAINT "discovery_dismissals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_mutes" ADD CONSTRAINT "discovery_mutes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_saved" ADD CONSTRAINT "discovery_saved_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_seed_exclusions" ADD CONSTRAINT "discovery_seed_exclusions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discovery_seed_exclusions" ADD CONSTRAINT "discovery_seed_exclusions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "annotation_xpointer_failures_file_idx" ON "annotation_xpointer_failures" USING btree ("book_file_id");--> statement-breakpoint
CREATE INDEX "audiobook_up_next_items_user_position_idx" ON "audiobook_up_next_items" USING btree ("user_id","position");--> statement-breakpoint
CREATE INDEX "audiobook_up_next_items_book_id_idx" ON "audiobook_up_next_items" USING btree ("book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rsd_user_session_id_uidx" ON "reading_session_deletions" USING btree ("user_id","session_id");--> statement-breakpoint
CREATE INDEX "rsd_user_book_started_at_idx" ON "reading_session_deletions" USING btree ("user_id","book_id","started_at");--> statement-breakpoint
CREATE INDEX "rsd_book_id_idx" ON "reading_session_deletions" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "notification_channel_codes_user_kind_created_idx" ON "notification_channel_codes" USING btree ("user_id","kind","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "notification_channel_codes_channel_id_idx" ON "notification_channel_codes" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "notification_channel_codes_created_idx" ON "notification_channel_codes" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "notification_channels_user_id_idx" ON "notification_channels" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "notification_channels_base_channel_id_idx" ON "notification_channels" USING btree ("base_channel_id") WHERE "notification_channels"."base_channel_id" is not null;--> statement-breakpoint
CREATE INDEX "notification_channels_session_id_idx" ON "notification_channels" USING btree ("session_id") WHERE "notification_channels"."session_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_channels_endpoint_hash_uidx" ON "notification_channels" USING btree ("endpoint_hash");--> statement-breakpoint
CREATE INDEX "notification_deliveries_open_idx" ON "notification_deliveries" USING btree ("channel_id","due_at") WHERE "notification_deliveries"."status" in ('waiting', 'sending');--> statement-breakpoint
CREATE INDEX "notification_deliveries_problems_idx" ON "notification_deliveries" USING btree ("channel_id","created_at" DESC NULLS FIRST) WHERE "notification_deliveries"."status" in ('failed', 'dropped');--> statement-breakpoint
CREATE INDEX "notification_deliveries_channel_created_idx" ON "notification_deliveries" USING btree ("channel_id","created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "notification_deliveries_created_idx" ON "notification_deliveries" USING btree ("created_at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "notification_deliveries_group_idx" ON "notification_deliveries" USING btree ("channel_id","group_key","finished_at");--> statement-breakpoint
CREATE INDEX "notification_deliveries_finished_idx" ON "notification_deliveries" USING btree ("finished_at") WHERE "notification_deliveries"."finished_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_deliveries_waiting_group_uidx" ON "notification_deliveries" USING btree ("channel_id","group_key",coalesce("recipient", '')) WHERE "notification_deliveries"."status" = 'waiting' and "notification_deliveries"."group_key" is not null;--> statement-breakpoint
CREATE INDEX "genre_blocks_blocked_by_idx" ON "genre_blocks" USING btree ("blocked_by");--> statement-breakpoint
CREATE INDEX "name_rules_created_at_idx" ON "name_rules" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "name_rules_created_by_idx" ON "name_rules" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "name_undos_expires_at_idx" ON "name_undos" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "name_undos_user_id_idx" ON "name_undos" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "read_aloud_alignment_audio_files_file_uidx" ON "read_aloud_alignment_audio_files" USING btree ("alignment_id","audio_file_id");--> statement-breakpoint
CREATE INDEX "read_aloud_alignment_audio_files_audio_idx" ON "read_aloud_alignment_audio_files" USING btree ("audio_file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "read_aloud_alignments_epub_file_uidx" ON "read_aloud_alignments" USING btree ("epub_file_id");--> statement-breakpoint
CREATE INDEX "read_aloud_alignments_job_idx" ON "read_aloud_alignments" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "discovery_dismissals_user_created_idx" ON "discovery_dismissals" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "discovery_saved_user_created_idx" ON "discovery_saved" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "book_series_name_key_idx" ON "book_series" USING btree (("name_key" COLLATE "C"),"id");--> statement-breakpoint
CREATE INDEX "book_series_sort_name_key_idx" ON "book_series" USING btree (("sort_name_key" COLLATE "C"),"id");--> statement-breakpoint
CREATE INDEX "bm_discovery_title_idx" ON "book_metadata" USING btree (btrim(regexp_replace(lower(public.bookorbit_unaccent(replace(split_part(split_part(split_part("title", ':', 1), '(', 1), '[', 1), '&', ' and '))), '[[:space:][:punct:]]+', ' ', 'g')));--> statement-breakpoint
CREATE INDEX "bm_title_key_book_id_idx" ON "book_metadata" USING btree (("title_key" COLLATE "C"),"book_id");--> statement-breakpoint
CREATE INDEX "bm_sort_title_key_book_id_idx" ON "book_metadata" USING btree (("sort_title_key" COLLATE "C"),"book_id");--> statement-breakpoint
CREATE INDEX "book_journal_entries_user_created_active_idx" ON "book_journal_entries" USING btree ("user_id","created_at") WHERE "book_journal_entries"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "bulk_runs" ADD CONSTRAINT "bulk_runs_kind_chk" CHECK ("bulk_runs"."kind" in ('book-refresh-metadata', 'book-re-extract-cover', 'book-embed-audio-cover', 'author-refresh-metadata', 'book-move', 'book-read-aloud', 'book-story-guide', 'book-reset-sort-title'));--> statement-breakpoint
ALTER TABLE "book_series" ADD CONSTRAINT "book_series_sort_name_source_chk" CHECK ("book_series"."sort_name_source" in ('auto', 'embedded', 'manual'));--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "bm_sort_title_source_chk" CHECK ("book_metadata"."sort_title_source" in ('auto', 'embedded', 'manual'));--> statement-breakpoint
ALTER TABLE "book_metadata" ADD CONSTRAINT "book_metadata_original_published_year_range_chk" CHECK ("book_metadata"."original_published_year" is null or ("book_metadata"."original_published_year" >= 1 and "book_metadata"."original_published_year" <= 2200));--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD CONSTRAINT "reading_sessions_edited_keeps_original_chk" CHECK ("reading_sessions"."edited_at" is null or ("reading_sessions"."original_started_at" is not null and "reading_sessions"."original_ended_at" is not null and "reading_sessions"."original_duration_seconds" is not null));--> statement-breakpoint
ALTER TABLE "provider_metadata_cache" ADD CONSTRAINT "provider_metadata_cache_namespace_chk" CHECK ("provider_metadata_cache"."namespace" in ('book', 'author', 'discover'));