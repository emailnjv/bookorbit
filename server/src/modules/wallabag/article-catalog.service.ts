import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Permission, type KoreaderArticleEdit, type KoreaderArticleFilter, type KoreaderArticleResult } from '@bookorbit/types';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { books, bookMetadata, userBookStatus, wallabagEntries as entries } from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { WallabagRepository } from './wallabag.repository';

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

export function resolveArticleEdit(
  edit: KoreaderArticleEdit,
  current: Pick<KoreaderArticleResult, 'value' | 'version' | 'editedAt'>,
  now: number,
): KoreaderArticleResult {
  const { field, value, baseVersion } = edit;
  const time = edit.editedAt ? Date.parse(edit.editedAt) : NaN;
  const reliable = time > 0 && time <= now;
  const newer = reliable && current.editedAt !== null && time > Date.parse(current.editedAt);
  const same = value === current.value;
  if (baseVersion > current.version || (baseVersion !== current.version && !newer) || (same && !newer)) {
    return { field, ...current, outcome: same ? 'unchanged' : 'keptServer' };
  }
  return { field, value, version: current.version + 1, editedAt: reliable ? new Date(time).toISOString() : null, outcome: 'applied' };
}

@Injectable()
export class ArticleCatalogService {
  private readonly logger = new Logger(ArticleCatalogService.name);

  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    private readonly repo: WallabagRepository,
  ) {}

  private visible(user: RequestUser, libraryId: number) {
    return and(
      eq(entries.userId, user.id),
      eq(books.libraryId, libraryId),
      eq(books.status, 'present'),
      sql`${books.primaryFileId} is not null and coalesce(${entries.staged}->>'activeMissing','false') <> 'true'`,
      ...buildContentFilterClauses(user.contentFilters, this.db),
    );
  }

  async list(user: RequestUser, query: { filter: KoreaderArticleFilter; before?: number; limit: number }) {
    const { libraryId, downloadAllowed } = await this.repo.assertAccess(user);
    if (!libraryId) return { articles: [], connected: false, canDownload: false, nextBefore: null };
    const { filter, before, limit } = query;
    const rows = await this.db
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
    return {
      articles: rows.slice(0, limit),
      connected: true,
      canDownload: downloadAllowed,
      nextBefore: rows.length > limit ? rows[limit - 1].bookId : null,
    };
  }

  async detail(user: RequestUser, bookId: number) {
    const { libraryId, downloadAllowed } = await this.repo.assertAccess(user, bookId);
    if (!libraryId) throw new ForbiddenException();
    const [article] = await this.db
      .select({ ...summary, tags: entries.tags })
      .from(entries)
      .innerJoin(books, eq(books.id, entries.bookId))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, entries.bookId))
      .where(and(this.visible(user, libraryId), eq(entries.bookId, bookId)));
    if (!article) throw new NotFoundException('Article unavailable');
    return { article, canDownload: downloadAllowed };
  }

  async assertDownload(user: RequestUser, bookId: number) {
    if (user.isSuperuser || user.permissions.includes(Permission.LibraryDownload)) return;
    const [article] = await this.db
      .select({ id: entries.bookId })
      .from(entries)
      .where(and(eq(entries.userId, user.id), eq(entries.bookId, bookId)));
    if (article) throw new ForbiddenException();
  }

  async edit(user: RequestUser, bookId: number, edit: KoreaderArticleEdit) {
    await this.repo.assertAccess(user, bookId);
    const started = Date.now();
    const ids = `bookId=${bookId} userId=${user.id} field=${edit.field}`;
    this.logger.log(`[article.sync_edit] [start] ${ids} - saving article change`);
    try {
      const result = await this.saveEdit(user.id, bookId, edit);
      this.logger.log(`[article.sync_edit] [end] ${ids} durationMs=${Date.now() - started} outcome=${result.outcome} - article change resolved`);
      return result;
    } catch (error) {
      const errorClass = error instanceof Error ? error.name : 'Unknown';
      const message = sanitizeLogValue(error instanceof Error ? error.message : error);
      this.logger.error(
        `[article.sync_edit] [fail] ${ids} durationMs=${Date.now() - started} errorClass=${errorClass} error="${message}" - article change failed`,
      );
      throw error;
    }
  }

  private saveEdit(userId: number, bookId: number, edit: KoreaderArticleEdit) {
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
      const result = resolveArticleEdit(edit, { value: row[field], version: row[version], editedAt: row[stamp]?.toISOString() ?? null }, Date.now());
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
