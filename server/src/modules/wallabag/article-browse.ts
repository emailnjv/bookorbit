import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PgSelect } from 'drizzle-orm/pg-core';
import { and, count, eq, sql, or, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ArticleFilters, ArticleBrowseRequest, ArticleBrowsePage, LibraryArticle } from '@bookorbit/types';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  wallabagEntries as e,
  books as b,
  bookMetadata as m,
  readingProgress as r,
  userBookStatus as s,
  collectionBooks,
  collections,
  authors,
  bookAuthors,
  annotations,
  articleSelections as selections,
  articleSelectionItems as items,
} from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { articleColumns, articleReady, WallabagRepository } from './wallabag.repository';

type Database = NodePgDatabase<typeof schema>;
const title = sql`coalesce(${m.title},${e.title})`;
const activeVersion = sql`concat(${b.primaryFileId},':',${e.epubVersion},':')`;
export const previewKey = sql`concat(${activeVersion},extract(epoch from ${m.coverUpdatedAt}))`;
// Changing artwork during a replacement review must not hide the current chapter or duration.
const activePreview = sql`starts_with(${e.previewVersion},${activeVersion})`;
const minutes = sql<number | null>`case when ${activePreview} then ${e.readingMinutes} end`;
const progress = sql<number>`coalesce(${r.percentage},0)`;
const state = sql<LibraryArticle['readingState']>`case when ${e.archived} or ${s.status}='read' then 'archived'
 when ${s.status}='reading' or (${progress}>0 and ${progress}<100) then 'inProgress' else 'unread' end`;
const initial = sql<string>`case when upper(left(trim(${title}),1)) collate "C" between 'A' and 'Z' then upper(left(trim(${title}),1)) else '#' end`;
const site = sql`${e.source}->>'site'`;
const byline = sql`coalesce((select string_agg(a.name,' ' order by ba.display_order) from ${bookAuthors} ba join ${authors} a on a.id=ba.author_id where ba.book_id=${e.bookId}),nullif(${e.source}->>'authors','[]'))`;
const hasHighlights = sql`exists(select 1 from ${annotations} h where h.book_id=${e.bookId} and h.user_id=${e.userId} and h.deleted_at is null)`;
const pageSize = 30;
function contains(field: SQL, value: string) {
  return sql`strpos(lower(${field}),lower(${value.trim()}))>0`;
}
function metadataFilters(f: ArticleFilters) {
  const publisher = sql`${m.publisher}`;
  return and(
    f.q ? or(...[title, byline, publisher, site, sql`array_to_string(${e.tags},' ')`].map((field) => contains(field, f.q!))) : undefined,
    f.author ? contains(byline, f.author) : undefined,
    f.publisher ? contains(publisher, f.publisher) : undefined,
    f.site ? contains(site, f.site) : undefined,
    f.language ? sql`lower(${m.language})=lower(${f.language})` : undefined,
    f.tag ? sql`${e.tags} @> array[${f.tag}]::text[]` : undefined,
    f.collectionId
      ? sql`exists(select 1 from ${collectionBooks} cb join ${collections} cl on cb.collection_id=cl.id where cb.book_id=${e.bookId} and cl.user_id=${e.userId} and cl.id=${f.collectionId})`
      : undefined,
    f.addedFrom ? sql`${b.addedAt}>=${f.addedFrom}::date` : undefined,
    f.addedTo ? sql`${b.addedAt}<${f.addedTo}::date+1` : undefined,
    f.publishedFrom ? sql`${m.publishedDate}>=${f.publishedFrom}::date` : undefined,
    f.publishedTo ? sql`${m.publishedDate}<=${f.publishedTo}::date` : undefined,
  );
}
export function articleWhere(db: Database, user: RequestUser, library: number, f: ArticleFilters, includeState = true) {
  for (const [min, max] of [
    [f.minProgress, f.maxProgress],
    [f.minMinutes, f.maxMinutes],
    [f.addedFrom, f.addedTo],
    [f.publishedFrom, f.publishedTo],
  ]) {
    if (min != null && max != null && min > max) throw new BadRequestException('Invalid article filter range');
  }
  return and(
    eq(e.userId, user.id),
    eq(b.libraryId, library),
    ...buildContentFilterClauses(user.contentFilters, db),
    metadataFilters(f),
    includeState && f.state && f.state !== 'all' ? sql`${state}=${f.state}` : undefined,
    f.favoritesOnly ? eq(e.favorite, true) : undefined,
    f.job ? eq(e.job, f.job) : undefined,
    f.minProgress != null ? sql`${progress}>=${f.minProgress}` : undefined,
    f.maxProgress != null ? sql`${progress}<=${f.maxProgress}` : undefined,
    f.minMinutes != null ? sql`${minutes}>=${f.minMinutes}` : undefined,
    f.maxMinutes != null ? sql`${minutes}<=${f.maxMinutes}` : undefined,
    f.highlights != null ? sql`${hasHighlights}=${f.highlights}` : undefined,
  );
}
function order(f: ArticleBrowseRequest) {
  const fields = {
    added: b.addedAt,
    title: sql`lower(trim(${title}))`,
    author: sql`lower(${byline})`,
    publisher: sql`lower(${m.publisher})`,
    published: m.publishedDate,
    lastRead: r.lastReadAt,
    progress,
    minutes,
  };
  const direction = f.direction === 'asc' ? sql`asc` : sql`desc`;
  const bucket = f.sort === 'title' ? sql`${initial} collate "C" ${direction},` : sql.empty();
  return sql`${bucket} ${fields[f.sort ?? 'added']} ${direction} nulls last, ${e.bookId} ${direction}`;
}
export function articleQuery<T extends PgSelect>(query: T) {
  return query
    .innerJoin(b, eq(b.id, e.bookId))
    .innerJoin(m, eq(m.bookId, e.bookId))
    .leftJoin(r, and(eq(r.userId, e.userId), eq(r.bookFileId, b.primaryFileId)))
    .leftJoin(s, and(eq(s.userId, e.userId), eq(s.bookId, e.bookId)));
}
function columns(userId: number, selectionId?: string, detail = false) {
  const { description, collections, ...summary } = articleColumns(userId);
  return {
    ...summary,
    ...(detail ? { description, collections } : {}),
    archived: sql<boolean>`${state}='archived'`,
    readingState: state,
    progress,
    addedAt: sql<string>`to_json(${b.addedAt})`,
    lastReadAt: sql<string | null>`to_json(${r.lastReadAt})`,
    previewPending: sql<boolean>`${articleReady} and ${activePreview} is not true and ${e.previewRetryAt} is null`,
    readingMinutes: minutes,
    firstPage: sql<string | null>`case when ${activePreview} then ${e.firstPage} end`,
    useFirstPage: sql<boolean>`${m.coverUpdatedAt} is null or coalesce((${m.coverSource}='extracted' and ${m.coverUpdatedAt}=${e.generatedCoverAt} and not ('cover'=any(${m.lockedFields}))),false)`,
    selected: selectionId
      ? sql<boolean>`exists(select 1 from ${items} i where i.selection_id=${selectionId} and i.book_id=${e.bookId})`
      : sql<boolean>`false`,
  };
}
@Injectable()
export class ArticleBrowse {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly repo: WallabagRepository,
  ) {}
  async library(user: RequestUser) {
    const { libraryId } = await this.repo.assertAccess(user);
    if (!libraryId) throw new ForbiddenException('Connect Wallabag first');
    return libraryId;
  }
  async countVisible(user: RequestUser): Promise<number> {
    const { libraryId } = await this.repo.access(user);
    if (!libraryId) return 0;
    const [row] = await this.db
      .select({ total: count() })
      .from(e)
      .innerJoin(b, eq(b.id, e.bookId))
      .innerJoin(m, eq(m.bookId, e.bookId))
      .where(articleWhere(this.db, user, libraryId, {}));
    return row.total;
  }
  async status(user: RequestUser) {
    const { libraryId } = await this.repo.assertAccess(user);
    return { status: libraryId ? await this.repo.status(user, libraryId) : null };
  }
  async detail(user: RequestUser, id: number) {
    const library = await this.library(user);
    const [article] = await articleQuery(
      this.db
        .select(columns(user.id, undefined, true))
        .from(e)
        .$dynamic(),
    )
      .where(and(articleWhere(this.db, user, library, {}), eq(e.bookId, id)))
      .limit(1);
    if (!article) throw new NotFoundException('Article unavailable');
    return article;
  }
  async browse(user: RequestUser, f: ArticleBrowseRequest): Promise<ArticleBrowsePage> {
    const library = await this.library(user);
    return this.db.transaction(
      async (tx) => {
        if (f.selectionId) {
          const [selection] = await tx
            .select({ id: selections.id })
            .from(selections)
            .where(and(eq(selections.userId, user.id), eq(selections.id, f.selectionId), sql`${selections.expires}>now()`));
          if (!selection) throw new NotFoundException('Selection expired. Select articles again.');
        }
        const where = articleWhere(this.db, user, library, f);
        const counts = { all: 0, unread: 0, inProgress: 0, archived: 0 };
        const letters: Record<string, number> = {};
        const bucket = f.sort === 'title' ? initial : sql<string>`''::text`;
        const groups = await articleQuery(
          tx
            .select({ state, bucket, n: sql<number>`count(*)::int` })
            .from(e)
            .$dynamic(),
        )
          .where(articleWhere(this.db, user, library, f, false))
          .groupBy(state, bucket);
        for (const row of groups) {
          counts.all += row.n;
          counts[row.state] += row.n;
          if (row.bucket && (!f.state || f.state === 'all' || row.state === f.state)) letters[row.bucket] = (letters[row.bucket] ?? 0) + row.n;
        }
        // Page IDs before loading bylines and previews, especially on deep letter jumps.
        const pageIds = articleQuery(tx.select({ id: e.bookId }).from(e).$dynamic())
          .where(where)
          .orderBy(order(f))
          .offset(f.offset ?? 0)
          .limit(pageSize)
          .as('page_ids');
        const articles = await articleQuery(tx.select(columns(user.id, f.selectionId)).from(e).$dynamic())
          .innerJoin(pageIds, eq(pageIds.id, e.bookId))
          .where(eq(e.userId, user.id))
          .orderBy(order(f));
        return { articles, counts, total: counts[f.state ?? 'all'], letters, pageSize };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }
  async collections(user: RequestUser, q?: string) {
    await this.library(user);
    return this.db
      .select({ id: collections.id, name: collections.name })
      .from(collections)
      .where(and(eq(collections.userId, user.id), q ? contains(sql`${collections.name}`, q) : undefined))
      .orderBy(collections.name, collections.id)
      .limit(50);
  }
}
