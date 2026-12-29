CREATE TABLE "vocabulary_removals" (
	"user_id" integer NOT NULL,
	"entry_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"removed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vocabulary_removals_user_id_entry_id_pk" PRIMARY KEY("user_id","entry_id")
);
--> statement-breakpoint
ALTER TABLE "vocabulary_removals" ADD CONSTRAINT "vocabulary_removals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;