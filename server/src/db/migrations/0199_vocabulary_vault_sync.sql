CREATE TABLE "vocabulary_operations" (
	"user_id" integer NOT NULL,
	"vault_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"capture_id" uuid,
	"digest" text NOT NULL,
	"entry_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vocabulary_operations_user_id_vault_id_operation_id_pk" PRIMARY KEY("user_id","vault_id","operation_id"),
	CONSTRAINT "vocabulary_operations_user_id_vault_id_capture_id_unique" UNIQUE("user_id","vault_id","capture_id")
);
--> statement-breakpoint
CREATE TABLE "vocabulary_vaults" (
	"user_id" integer NOT NULL,
	"vault_id" uuid NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"disabled" text[] DEFAULT '{}' NOT NULL,
	CONSTRAINT "vocabulary_vaults_user_id_vault_id_pk" PRIMARY KEY("user_id","vault_id")
);
--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "classification" text DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "group_id" uuid GENERATED ALWAYS AS (case when classification='domain' then id else md5(user_id::text || ':' || lower(language) || ':' || search_form)::uuid end) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "domains" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "label" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "discovery_day" text;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "imported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "approval_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_entries" ADD COLUMN "encounters" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "vocabulary_operations" ADD CONSTRAINT "vocabulary_operations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vocabulary_vaults" ADD CONSTRAINT "vocabulary_vaults_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vocab_group_idx" ON "vocabulary_entries" USING btree ("user_id","group_id","first_seen_at");