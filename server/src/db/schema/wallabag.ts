import { uuid, primaryKey, boolean, serial, integer, text, timestamp, pgTable, jsonb, index, uniqueIndex } from 'drizzle-orm/pg-core';
import type { ArticleBulkChange, ArticleFilters, ArticleJob, ArticleSource, ArticleState } from '@bookorbit/types';
import { users } from './auth';
import { books } from './books';
import { libraries } from './libraries';

export const wallabagConnections = pgTable('wallabag_connections', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  libraryId: integer('library_id')
    .notNull()
    .unique()
    .references(() => libraries.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  remoteUser: text('remote_user').notNull(),
  credentials: text('credentials').notNull(),
  lastSync: timestamp('last_sync', { withTimezone: true }),
  lastFull: timestamp('last_full', { withTimezone: true }),
  metadataVersion: integer('metadata_version').notNull().default(0),
  checkpoint: jsonb('checkpoint').$type<{ metadataVersion?: number; start: string; page: number; processed: number; total: number }>(),
  workerToken: text('worker_token'),
  paused: boolean('paused').notNull().default(false),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  processed: integer('processed').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  total: integer('total').notNull().default(0),
  error: text('error'),
});
export const articleRevisions = pgTable(
  'article_revisions',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    previous: jsonb('previous').notNull(),
    publishedPath: text('published_path').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('article_revision_owner').on(t.userId, t.bookId, t.id)],
);
export const articlePublishers = pgTable(
  'article_publishers',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    normalized: text('normalized').notNull(),
    aliases: text('aliases').array().notNull().default([]),
  },
  (t) => [uniqueIndex('ap_name').on(t.userId, t.normalized)],
);
export const articleRules = pgTable(
  'article_rules',
  {
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    pattern: text('pattern').notNull(),
    publisherId: integer('publisher_id')
      .notNull()
      .references(() => articlePublishers.id, { onDelete: 'cascade' }),
  },
  (t) => [uniqueIndex('ar_pattern').on(t.userId, t.pattern)],
);
export const wallabagEntries = pgTable(
  'wallabag_entries',
  {
    bookId: integer('book_id')
      .primaryKey()
      .references(() => books.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => wallabagConnections.userId, { onDelete: 'cascade' }),
    remoteId: integer('remote_id').notNull(),
    title: text('title').notNull(),
    source: jsonb('source').$type<ArticleSource>(),
    savedHtml: text('saved_html'),
    leadImage: text('lead_image'),
    publisherId: integer('publisher_id').references(() => articlePublishers.id, { onDelete: 'set null' }),
    suggestedPublisher: text('suggested_publisher'),
    authorAmbiguous: boolean('author_ambiguous').notNull().default(false),
    job: text('job').$type<ArticleJob>().notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    nextRun: timestamp('next_run', { withTimezone: true }).defaultNow().notNull(),
    claimToken: text('claim_token'),
    epubVersion: text('epub_version'),
    readingMinutes: integer('reading_minutes'),
    firstPage: text('first_page'),
    previewVersion: text('preview_version'),
    generatedCoverAt: timestamp('generated_cover_at', { withTimezone: true }),
    previewRetryAt: timestamp('preview_retry_at', { withTimezone: true }),
    staged: jsonb('staged').$type<{
      path: string;
      hash: string;
      version: string;
      activeHash: string | null;
      activeMissing?: boolean;
      revision: number;
      digest: string;
    }>(),
    digest: text('digest').notNull(),
    base: jsonb('base').$type<ArticleState>().notNull(),
    archived: boolean('archived').notNull(),
    favorite: boolean('favorite').notNull(),
    favoriteVersion: integer('favorite_version').notNull().default(0),
    archivedVersion: integer('archived_version').notNull().default(0),
    favoriteUpdatedAt: timestamp('favorite_updated_at', { withTimezone: true }),
    archivedUpdatedAt: timestamp('archived_updated_at', { withTimezone: true }),
    tags: text('tags').array().notNull(),
    dirty: boolean('dirty').notNull().default(false),
    revision: integer('revision').notNull().default(0),
    seen: timestamp('seen', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('wallabag_minutes_idx').on(t.userId, t.readingMinutes, t.bookId),
    index('wallabag_preview_idx').on(t.previewRetryAt, t.bookId),
    index('wallabag_jobs_idx').on(t.job, t.nextRun, t.userId, t.bookId),
    uniqueIndex('wallabag_remote_idx').on(t.userId, t.remoteId),
    index('wallabag_favorite_idx').on(t.userId, t.favorite, t.bookId),
    index('wallabag_archived_idx').on(t.userId, t.archived, t.bookId),
    index('wallabag_list_idx').on(t.userId, t.bookId),
    index('wallabag_titles_idx').using('gin', t.title.op('gin_trgm_ops')),
    index('wallabag_tags_idx').using('gin', t.tags),
    index('wallabag_pending_idx').on(t.userId, t.dirty, t.bookId),
  ],
);

export const articleSelections = pgTable(
  'article_selections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    filters: jsonb('filters').$type<ArticleFilters>().notNull(),
    change: jsonb('change').$type<ArticleBulkChange>(),
    expires: timestamp('expires', { withTimezone: true }).notNull(),
    total: integer('total').notNull().default(0),
    after: integer('after_id').notNull().default(0),
    processed: integer('processed').notNull().default(0),
    succeeded: integer('succeeded').notNull().default(0),
    failed: integer('failed').notNull().default(0),
  },
  (t) => [index('article_selections_expiry').on(t.expires), index('article_selections_owner').on(t.userId)],
);
export const articleSelectionItems = pgTable(
  'article_selection_items',
  {
    selectionId: uuid('selection_id')
      .notNull()
      .references(() => articleSelections.id, { onDelete: 'cascade' }),
    bookId: integer('book_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.selectionId, t.bookId] })],
);
