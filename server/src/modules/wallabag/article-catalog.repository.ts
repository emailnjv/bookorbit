import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Permission, type KoreaderArticleEdit, type KoreaderArticleFilter, type KoreaderArticleResult } from '@bookorbit/types';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  reportEditions as reports,
  reportLibraries,
  reportDefaults,
  books,
  bookMetadata,
  userBookStatus,
  wallabagEntries as entries,
} from '../../db/schema';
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
  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    private readonly libraries: LibraryScopeService,
  ) {}
  async native(user: RequestUser, query: { filter: KoreaderArticleFilter; before?: number; limit: number }, bookId?: number) {
    if (!user.isSuperuser && !user.permissions?.includes(Permission.ArticleImport)) return null;
    const [owner] = await this.db.select({ id: reportLibraries.libraryId }).from(reportLibraries).where(eq(reportLibraries.userId, user.id));
    if (!owner || !(await this.libraries.canSee(user, owner.id))) return null;
    const { filter, before, limit } = query;
    return this.db
      .select({
        ...summary,
        bookId: reports.bookId,
        title: sql<string>`coalesce(${bookMetadata.title},${reports.title})`,
        archived: reports.archived,
        favorite: reports.favorite,
        archivedVersion: reports.archivedVersion,
        favoriteVersion: reports.favoriteVersion,
      })
      .from(reports)
      .innerJoin(books, eq(books.id, reports.bookId))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, reports.bookId))
      .leftJoin(reportDefaults, eq(reportDefaults.issueId, reports.issueId))
      .where(
        and(
          eq(reports.userId, user.id),
          eq(books.libraryId, owner.id),
          eq(books.status, 'present'),
          eq(reports.status, 'ready'),
          bookId ? eq(reports.bookId, bookId) : eq(reports.edition, reportDefaults.edition),
          before ? lt(reports.bookId, before) : undefined,
          filter === 'favorites' ? eq(reports.favorite, true) : filter === 'all' ? undefined : eq(reports.archived, filter === 'archived'),
          ...buildContentFilterClauses(user.contentFilters, this.db),
        ),
      )
      .orderBy(desc(reports.bookId))
      .limit(limit + 1);
  }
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

    if (article) return true;
    const [native] = await this.db
      .select({ id: reports.bookId })
      .from(reports)
      .where(and(eq(reports.userId, user.id), eq(reports.bookId, bookId)));
    return !!native;
  }
  saveEdit(
    userId: number,
    bookId: number,
    edit: KoreaderArticleEdit,
    resolve: (current: Pick<KoreaderArticleResult, 'value' | 'version' | 'editedAt'>) => KoreaderArticleResult,
    native = false,
  ) {
    const table = native ? reports : entries;
    const match = and(eq(table.userId, userId), eq(table.bookId, bookId));
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          favorite: table.favorite,
          archived: table.archived,
          favoriteVersion: table.favoriteVersion,
          archivedVersion: table.archivedVersion,
          favoriteUpdatedAt: table.favoriteUpdatedAt,
          archivedUpdatedAt: table.archivedUpdatedAt,
        })
        .from(table)
        .where(match)
        .for('update');
      if (!row) throw new ForbiddenException();
      const field = edit.field;
      const version = `${field}Version` as const;
      const stamp = `${field}UpdatedAt` as const;
      const result = resolve({ value: row[field], version: row[version], editedAt: row[stamp]?.toISOString() ?? null });
      if (result.outcome !== 'applied') return result;
      const updatedAt = result.editedAt ? new Date(result.editedAt) : null;
      const values =
        field === 'favorite'
          ? { favorite: result.value, favoriteVersion: result.version, favoriteUpdatedAt: updatedAt }
          : { archived: result.value, archivedVersion: result.version, archivedUpdatedAt: updatedAt };
      if (native) await tx.update(reports).set(values).where(match);
      else
        await tx
          .update(entries)
          .set({ ...values, dirty: true, revision: sql`${entries.revision}+1` })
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
