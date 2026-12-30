import { pgTable, integer, serial, uuid, text, date, timestamp, boolean, index, unique, foreignKey, primaryKey } from 'drizzle-orm/pg-core';
import type { ReportStatus, ReportFormat } from '@bookorbit/types';
import { users } from './auth';
import { libraries, libraryFolders } from './libraries';
import { books } from './books';

const owner = () =>
  integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });
const time = (name: string) => timestamp(name, { withTimezone: true });

export const reportLibraries = pgTable('report_libraries', {
  userId: owner().primaryKey(),
  libraryId: integer('library_id')
    .notNull()
    .unique()
    .references(() => libraries.id, { onDelete: 'cascade' }),
  folderId: integer('folder_id')
    .notNull()
    .references(() => libraryFolders.id, { onDelete: 'cascade' }),
});
export const reportSeries = pgTable(
  'report_series',
  {
    userId: owner(),
    key: text('key').notNull(),
    name: text('name').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
);
export const reportTokens = pgTable(
  'report_tokens',
  {
    id: serial('id').primaryKey(),
    userId: owner(),
    name: text('name').notNull(),
    digest: text('digest').unique().notNull(),
    seriesKey: text('series_key'),
    createSeries: boolean('create_series').notNull().default(false),
    expiresAt: time('expires_at').notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.userId, t.seriesKey], foreignColumns: [reportSeries.userId, reportSeries.key] }),
    index('report_token_owner').on(t.userId),
  ],
);
export const reportIssues = pgTable(
  'report_issues',
  {
    id: serial('id').primaryKey(),
    userId: owner(),
    seriesKey: text('series_key'),
    issueDate: date('issue_date'),
    editions: integer('editions').notNull().default(0),
    restoreBarrier: integer('restore_barrier').notNull().default(0),
  },
  (t) => [
    unique().on(t.userId, t.id),
    unique().on(t.userId, t.seriesKey, t.issueDate),
    foreignKey({ columns: [t.userId, t.seriesKey], foreignColumns: [reportSeries.userId, reportSeries.key] }),
  ],
);

export const reportEditions = pgTable(
  'report_editions',
  {
    bookId: integer('book_id')
      .primaryKey()
      .references(() => books.id, { onDelete: 'cascade' }),
    userId: owner(),
    issueId: integer('issue_id').notNull(),
    edition: integer('edition').notNull(),
    submittedAt: time('submitted_at').defaultNow().notNull(),
    source: text('source').notNull(),
    sourceUrl: text('source_url'),
    title: text('title').notNull(),
    format: text('format').$type<ReportFormat>().notNull(),
    body: text('body').notNull(),
    digest: text('digest').notNull(),
    warnings: text('warnings').array().default([]).notNull(),
    status: text('status').$type<ReportStatus>().default('queued').notNull(),
    nextRun: time('next_run').defaultNow().notNull(),
    attempts: integer('attempts').notNull().default(0),
    claimToken: uuid('claim_token'),
    favorite: boolean('favorite').default(false).notNull(),
    archived: boolean('archived').default(false).notNull(),
    favoriteVersion: integer('favorite_version').notNull().default(0),
    archivedVersion: integer('archived_version').notNull().default(0),
    favoriteUpdatedAt: time('favorite_updated_at'),
    archivedUpdatedAt: time('archived_updated_at'),
  },
  (t) => [
    unique().on(t.userId, t.issueId, t.edition),
    unique().on(t.issueId, t.digest),
    unique().on(t.userId, t.bookId),
    foreignKey({ columns: [t.userId, t.issueId], foreignColumns: [reportIssues.userId, reportIssues.id] }).onDelete('cascade'),
    index('report_jobs').on(t.status, t.nextRun, t.bookId),
  ],
);
export const reportDefaults = pgTable(
  'report_defaults',
  {
    issueId: integer('issue_id').primaryKey(),
    userId: owner(),
    edition: integer('edition').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.userId, t.issueId, t.edition],
      foreignColumns: [reportEditions.userId, reportEditions.issueId, reportEditions.edition],
    }).onDelete('cascade'),
  ],
);
export const reportRestores = pgTable(
  'report_restores',
  {
    id: serial('id').primaryKey(),
    userId: owner(),
    issueId: integer('issue_id').notNull(),
    edition: integer('edition').notNull(),
    restoredAt: time('restored_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      columns: [t.userId, t.issueId, t.edition],
      foreignColumns: [reportEditions.userId, reportEditions.issueId, reportEditions.edition],
    }).onDelete('cascade'),
  ],
);
export const reportImports = pgTable(
  'report_imports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: owner(),
    integration: integer('integration').notNull(),
    deliveryId: text('delivery_id').notNull(),
    bookId: integer('book_id').notNull(),
    digest: text('digest').notNull(),
    receivedAt: time('received_at').defaultNow().notNull(),
  },
  (t) => [
    unique().on(t.userId, t.integration, t.deliveryId),
    index('report_receipt_rate').on(t.userId, t.receivedAt),
    index('report_receipt_book').on(t.userId, t.bookId, t.receivedAt),
    foreignKey({ columns: [t.userId, t.bookId], foreignColumns: [reportEditions.userId, reportEditions.bookId] }).onDelete('cascade'),
  ],
);
export const reportDrafts = pgTable(
  'report_drafts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: owner(),
    body: text('body'),
    sourceUrl: text('source_url'),
    expiresAt: time('expires_at').notNull(),
  },
  (t) => [index('report_drafts_expiry').on(t.expiresAt)],
);
export const reportCleanup = pgTable('report_cleanup', {
  id: serial('id').primaryKey(),
  userId: owner(),
  bookId: integer('book_id').notNull(),
});
