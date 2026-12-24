import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { type KoreaderArticleEdit, type KoreaderArticleFilter, type KoreaderArticleResult } from '@bookorbit/types';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { books, bookMetadata, userBookStatus, wallabagEntries as entries } from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { articleReady } from './wallabag.repository';

const state = {
  favorite: entries.favorite,
  archived: entries.archived,
  favoriteVersion: entries.favoriteVersion,
  archivedVersion: entries.archivedVersion,
};
const summary = {
  ...state,
  bookId: entries.bookId,
  fileId: sql<number>`${books.primaryFileId}`,
  title: sql<string>`coalesce(${bookMetadata.title},${entries.title})`,
  publisher: bookMetadata.publisher,
  publishedDate: bookMetadata.publishedDate,
  coverUpdatedAt: bookMetadata.coverUpdatedAt,
};

@Injectable()
export class ArticleCatalogRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}
  private visible(user: RequestUser, libraryId: number) {
    return and(eq(entries.userId, user.id), eq(books.libraryId, libraryId), articleReady, ...buildContentFilterClauses(user.contentFilters, this.db));
  }

  list(user: RequestUser, libraryId: number, query: { filter: KoreaderArticleFilter; before?: number; limit: number }) {
    const { filter, before, limit } = query;
    return this.db
      .select(summary)
      .from(entries)
      .innerJoin(books, eq(books.id, entries.bookId))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, entries.bookId))
      .where(
        and(
          this.visible(user, libraryId),
          before ? lt(entries.bookId, before) : undefined,
          filter === 'favorites' ? eq(entries.favorite, true) : filter === 'all' ? undefined : eq(entries.archived, filter === 'archived'),
        ),
      )
      .orderBy(desc(entries.bookId))
      .limit(limit + 1);
  }
  async detail(user: RequestUser, libraryId: number, bookId: number) {
    const [article] = await this.db
      .select({ ...summary, tags: entries.tags })
      .from(entries)
      .innerJoin(books, eq(books.id, entries.bookId))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, entries.bookId))
      .where(and(this.visible(user, libraryId), eq(entries.bookId, bookId)));

    return article;
  }
  async hasArticle(user: RequestUser, bookId: number) {
    const [article] = await this.db
      .select({ id: entries.bookId })
      .from(entries)
      .where(and(eq(entries.userId, user.id), eq(entries.bookId, bookId)));

    return !!article;
  }
  saveEdit(
    userId: number,
    bookId: number,
    edit: KoreaderArticleEdit,
    resolve: (current: Pick<KoreaderArticleResult, 'value' | 'version' | 'editedAt'>) => KoreaderArticleResult,
  ) {
    const match = and(eq(entries.userId, userId), eq(entries.bookId, bookId));
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ ...state, favoriteUpdatedAt: entries.favoriteUpdatedAt, archivedUpdatedAt: entries.archivedUpdatedAt })
        .from(entries)
        .where(match)
        .for('update');
      if (!row) throw new ForbiddenException();
      const field = edit.field;
      const version = `${field}Version` as const;
      const stamp = `${field}UpdatedAt` as const;
      const result = resolve({ value: row[field], version: row[version], editedAt: row[stamp]?.toISOString() ?? null });
      if (result.outcome !== 'applied') return result;
      await tx
        .update(entries)
        .set({
          [field]: result.value,
          [version]: result.version,
          [stamp]: result.editedAt ? new Date(result.editedAt) : null,
          dirty: true,
          revision: sql`${entries.revision}+1`,
        })
        .where(match);
      if (field === 'archived' && !result.value && row.archived) {
        await tx
          .update(userBookStatus)
          .set({ status: 'unread', source: 'auto', finishedAt: null })
          .where(and(eq(userBookStatus.userId, userId), eq(userBookStatus.bookId, bookId), eq(userBookStatus.status, 'read')));
      }
      return result;
    });
  }
}
