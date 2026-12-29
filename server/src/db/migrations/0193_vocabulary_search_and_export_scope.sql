ALTER TABLE "vocabulary_jobs" ADD COLUMN "filter" jsonb;--> statement-breakpoint
ALTER TABLE "vocabulary_jobs" ADD COLUMN "action_key" text;--> statement-breakpoint
ALTER TABLE "vocabulary_sources" ADD COLUMN "first_observed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_sources" ADD COLUMN "context_cleared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "vocab_search_idx" ON "vocabulary_entries" USING gin ("search_form" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "vocab_definition_idx" ON "vocabulary_entries" USING gin ("definition" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "vocab_source_title_idx" ON "vocabulary_sources" USING gin ("source_title" gin_trgm_ops);