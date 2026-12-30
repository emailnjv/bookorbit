CREATE TABLE "vocabulary_dictionaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer,
	"name" text NOT NULL,
	"language" text NOT NULL,
	"version" text NOT NULL,
	"words" integer DEFAULT 0 NOT NULL,
	"ready" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vocabulary_headwords" (
	"dictionary_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"word" text NOT NULL,
	"senses" jsonb NOT NULL,
	CONSTRAINT "vocabulary_headwords_dictionary_id_ordinal_pk" PRIMARY KEY("dictionary_id","ordinal")
);
--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "language_origin" text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "definition_origin" text DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "meanings" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "proposal" jsonb;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "ignored" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "work" text;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "ready_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "work_id" uuid;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "input_key" text;--> statement-breakpoint
ALTER TABLE "vocabulary_imports" ADD COLUMN "policy_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_imports" ADD COLUMN "titles" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_imports" ADD COLUMN "dates" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_dictionaries" ADD CONSTRAINT "vocabulary_dictionaries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_headwords" ADD CONSTRAINT "vocabulary_headwords_dictionary_id_vocabulary_dictionaries_id_fk" FOREIGN KEY ("dictionary_id") REFERENCES "public"."vocabulary_dictionaries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vocab_dictionary_owner" ON "vocabulary_dictionaries" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "vocab_lookup_idx" ON "vocabulary_headwords" USING btree ("dictionary_id","word");--> statement-breakpoint
CREATE INDEX "vocab_queue_idx" ON "vocabulary_entries" USING btree ("work","ready_at","user_id");--> statement-breakpoint
CREATE INDEX "vocab_progress_idx" ON "vocabulary_entries" USING btree ("user_id","work");