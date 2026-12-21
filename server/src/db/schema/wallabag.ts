import { boolean, integer, text, timestamp, pgTable, jsonb, index, uniqueIndex } from 'drizzle-orm/pg-core';
import type { ArticleState } from '@bookorbit/types';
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
  checkpoint: jsonb('checkpoint').$type<{ start: string; page: number; processed: number; total: number }>(),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  processed: integer('processed').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  total: integer('total').notNull().default(0),
  error: text('error'),
});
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
    digest: text('digest').notNull(),
    base: jsonb('base').$type<ArticleState>().notNull(),
    archived: boolean('archived').notNull(),
    favorite: boolean('favorite').notNull(),
    tags: text('tags').array().notNull(),
    dirty: boolean('dirty').notNull().default(false),
    revision: integer('revision').notNull().default(0),
    seen: timestamp('seen', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('wallabag_remote_idx').on(t.userId, t.remoteId),
    index('wallabag_list_idx').on(t.userId, t.bookId),
    index('wallabag_titles_idx').using('gin', t.title.op('gin_trgm_ops')),
    index('wallabag_tags_idx').using('gin', t.tags),
    index('wallabag_pending_idx').on(t.userId, t.dirty, t.bookId),
  ],
);
