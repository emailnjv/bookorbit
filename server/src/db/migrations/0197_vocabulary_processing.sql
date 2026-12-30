ALTER TABLE "vocabulary_dictionaries" ADD COLUMN "metadata" jsonb;--> statement-breakpoint
ALTER TABLE "vocabulary_dictionaries" ADD COLUMN "indexing_error" text;--> statement-breakpoint
ALTER TABLE "vocabulary_dictionaries" ADD COLUMN "lease_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "primary_origin" text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "task" text;--> statement-breakpoint
CREATE INDEX "vocab_legacy_idx" ON "vocabulary_entries" USING btree ("definition_origin","id");