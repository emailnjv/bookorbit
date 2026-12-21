CREATE TABLE "wallabag_connections" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"library_id" integer NOT NULL,
	"url" text NOT NULL,
	"remote_user" text NOT NULL,
	"credentials" text NOT NULL,
	"last_sync" timestamp with time zone,
	"last_full" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"processed" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"error" text,
	CONSTRAINT "wallabag_connections_library_id_unique" UNIQUE("library_id")
);
--> statement-breakpoint
CREATE TABLE "wallabag_entries" (
	"book_id" integer PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"remote_id" integer NOT NULL,
	"title" text NOT NULL,
	"digest" text NOT NULL,
	"base" jsonb NOT NULL,
	"archived" boolean NOT NULL,
	"favorite" boolean NOT NULL,
	"tags" text[] NOT NULL,
	"dirty" boolean DEFAULT false NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"seen" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "wallabag_connections" ADD CONSTRAINT "wallabag_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallabag_connections" ADD CONSTRAINT "wallabag_connections_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD CONSTRAINT "wallabag_entries_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallabag_entries" ADD CONSTRAINT "wallabag_entries_user_id_wallabag_connections_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."wallabag_connections"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "wallabag_remote_idx" ON "wallabag_entries" USING btree ("user_id","remote_id");--> statement-breakpoint
CREATE INDEX "wallabag_list_idx" ON "wallabag_entries" USING btree ("user_id","book_id");--> statement-breakpoint
CREATE INDEX "wallabag_pending_idx" ON "wallabag_entries" USING btree ("user_id","dirty","book_id");