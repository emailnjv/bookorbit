import { index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { ArticleDetectionState, ArticleEvidence } from '@bookorbit/types';
import { users } from './auth';
import { wallabagEntries } from './wallabag';

export const articleDetections = pgTable(
  'article_detections',
  {
    bookId: integer('book_id')
      .primaryKey()
      .references(() => wallabagEntries.bookId, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('evidence_key').notNull(),
    digest: text('digest').notNull(),
    evidence: jsonb('evidence').$type<ArticleEvidence>().notNull(),
    state: text('state').$type<ArticleDetectionState>().notNull(),
    names: text('names').array().notNull().default([]),
    credit: text('credit'),
    updated: timestamp('updated', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('article_detections_review_idx').on(t.userId, t.state, t.bookId)],
);
