import { refreshSortTitlesForBooks } from '../../db/book-sort-title';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { type RequestUser } from '../../common/types/request-user';
import { authors, bookAuthors, collectionBooks, collections } from '../../db/schema';
import { Inject, Injectable, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Permission, type ArticlePage, type ArticleState } from '@bookorbit/types';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { getTableColumns, and, eq, lt, gt, or, isNull, sql, desc, ilike, arrayContains, inArray } from 'drizzle-orm';
import { bumpKoreaderHashRevisions } from '../../db/book-file-hash-history';
import { writeKoboTombstones } from '../../db/kobo-entitlement-tombstones';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  books,
  bookFiles,
  bookMetadata,
  libraries,
  libraryFolders,
  userLibraryAccess,
  userBookStatus as status,
  wallabagConnections as c,
  wallabagEntries as e,
  users,
  userPermissions,
} from '../../db/schema';
import type { ListArticlesDto, UpdateArticleDto } from './dto';

type Db = NodePgDatabase<typeof schema>;
export type Connection = typeof c.$inferSelect;
export type StoredEntry = typeof e.$inferSelect;
const entrySummary = { ...getTableColumns(e), savedHtml: sql<null>`null`, firstPage: sql<null>`null` };
const available = () => or(isNull(c.leaseUntil), lt(c.leaseUntil, new Date()));
const lease = () => new Date(Date.now() + 10 * 60000);
const statusJoin = and(eq(e.bookId, status.bookId), eq(e.userId, status.userId));
const scope = (userId: number, bookId: number) => and(eq(e.userId, userId), eq(e.bookId, bookId));
export const articleReady = sql<boolean>`${books.status}='present' and ${books.primaryFileId} is not null and coalesce(${e.staged}->>'activeMissing','false') <> 'true'`;
export const articleColumns = (userId: number) => ({
  bookId: e.bookId,
  fileId: sql<number>`${books.primaryFileId}`,
  title: sql<string>`coalesce(${bookMetadata.title},${e.title})`,
  contentType: sql<'article'>`'article'`,
  libraryId: books.libraryId,
  job: e.job,
  epubVersion: e.epubVersion,
  epubReady: articleReady,
  publisher: bookMetadata.publisher,
  publisherId: e.publisherId,
  suggestedPublisher: e.suggestedPublisher,
  authorAmbiguous: e.authorAmbiguous,
  lockedFields: bookMetadata.lockedFields,
  language: bookMetadata.language,
  publishedDate: bookMetadata.publishedDate,
  description: bookMetadata.description,
  coverUpdatedAt: sql<string | null>`${bookMetadata.coverUpdatedAt}::text`,
  authors: sql<
    { id: number; name: string }[]
  >`coalesce((select json_agg(json_build_object('id',a.id,'name',a.name) order by ba.display_order) from ${bookAuthors} ba join ${authors} a on a.id=ba.author_id where ba.book_id=${e.bookId}),'[]')`,
  collections: sql<
    { id: number; name: string }[]
  >`coalesce((select json_agg(json_build_object('id',cl.id,'name',cl.name) order by cl.id) from ${collectionBooks} cb join ${collections} cl on cl.id=cb.collection_id where cb.book_id=${e.bookId} and cl.user_id=${userId}),'[]')`,
  source: e.source,
  archived: e.archived,
  favorite: e.favorite,
  tags: e.tags,
});
@Injectable()
export class WallabagRepository {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly libraries: LibraryScopeService,
  ) {}
  async access(user: RequestUser) {
    const [row] = await this.db
      .select({ library: c.libraryId, admin: users.isSuperuser, grant: userPermissions.permissionName })
      .from(users)
      .leftJoin(c, eq(c.userId, users.id))
      .leftJoin(userPermissions, and(eq(users.id, userPermissions.userId), eq(userPermissions.permissionName, Permission.WallabagSync)))
      .where(and(eq(users.id, user.id), eq(users.active, true)));
    const ownerAllowed = !!(row?.admin || row?.grant);
    const syncAllowed = ownerAllowed && (user.isSuperuser || user.permissions.includes(Permission.WallabagSync));
    const libraryAllowed = !!(syncAllowed && row?.library && (await this.libraries.canSee(user, row.library)));
    return {
      ownerAllowed,
      syncAllowed,
      libraryAllowed,
      libraryId: libraryAllowed ? row.library : null,
      connected: syncAllowed && !!row?.library,
      downloadAllowed: libraryAllowed && (user.isSuperuser || user.permissions.includes(Permission.LibraryDownload)),
    };
  }
  async assertAccess(user: RequestUser, bookId?: number) {
    const a = await this.access(user);
    if (!a.syncAllowed || (a.connected && !a.libraryAllowed)) throw new ForbiddenException('Check Wallabag sync and Articles library access');
    if (bookId !== undefined) {
      if (!a.libraryId) throw new ForbiddenException();
      const [ok] = await this.db
        .select({ id: e.bookId })
        .from(e)
        .innerJoin(books, eq(books.id, e.bookId))
        .where(and(scope(user.id, bookId), eq(books.libraryId, a.libraryId), ...buildContentFilterClauses(user.contentFilters, this.db)));
      if (!ok) throw new ForbiddenException();
    }
    return a;
  }
  async connect(userId: number, root: string, account: Pick<Connection, 'credentials' | 'url' | 'remoteUser'>) {
    await this.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(c).where(eq(c.userId, userId)).for('update');
      if (existing) {
        if (existing.url !== account.url || existing.remoteUser !== account.remoteUser)
          throw new ConflictException('Reconnect the original Wallabag account');
        if (existing.leaseUntil && existing.leaseUntil > new Date()) throw new ConflictException('Sync already running');
        await tx.update(c).set(account).where(eq(c.userId, userId));
        return;
      }
      const [library] = await tx
        .insert(libraries)
        .values({ name: 'Articles (' + userId + ')', readOnly: true, scanMode: 'manual', watch: false })
        .returning({ id: libraries.id });
      const libraryId = library.id;
      await tx.insert(libraryFolders).values({ libraryId, path: root });
      await tx.insert(userLibraryAccess).values({ userId, libraryId, accessLevel: 'viewer' });
      await tx.insert(c).values({ userId, libraryId, ...account });
    });
  }
  async list(user: RequestUser, dto: ListArticlesDto): Promise<ArticlePage> {
    const userId = user.id;
    const { libraryId } = await this.assertAccess(user);
    if (!libraryId) return { status: null, articles: [], hasMore: false };
    const visible = and(eq(e.userId, userId), eq(books.libraryId, libraryId), ...buildContentFilterClauses(user.contentFilters, this.db));
    const account = await this.status(user, libraryId, !dto.before);
    if (!account) return { status: null, articles: [], hasMore: false };
    const ready = articleReady;
    const rows = await this.db
      .select(articleColumns(userId))
      .from(e)
      .innerJoin(books, eq(e.bookId, books.id))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, e.bookId))
      .where(
        and(
          visible,
          dto.includePending ? undefined : ready,
          dto.job ? eq(e.job, dto.job) : undefined,
          dto.before ? lt(e.bookId, dto.before) : undefined,
          dto.q ? ilike(bookMetadata.title, '%' + dto.q + '%') : undefined,
          dto.tag ? arrayContains(e.tags, [dto.tag]) : undefined,
          dto.filter === 'favorites'
            ? eq(e.favorite, true)
            : dto.filter === 'unread' || dto.filter === 'archived'
              ? eq(e.archived, dto.filter === 'archived')
              : undefined,
        ),
      )
      .orderBy(desc(e.bookId))
      .limit(31);
    return { articles: rows.slice(0, 30), hasMore: rows.length > 30, status: account };
  }
  async status(user: RequestUser, libraryId: number, counts = true): Promise<ArticlePage['status']> {
    const userId = user.id;
    const visible = and(eq(e.userId, userId), eq(books.libraryId, libraryId), ...buildContentFilterClauses(user.contentFilters, this.db));
    const [account] = await this.db
      .select({
        url: c.url,
        paused: c.paused,
        lastSync: c.lastSync,
        leaseUntil: c.leaseUntil,
        processed: c.processed,
        failed: c.failed,
        total: c.total,
        error: c.error,
      })
      .from(c)
      .where(eq(c.userId, userId));
    if (!account) return null;
    const jobs = !counts
      ? []
      : await this.db
          .select({ job: e.job, n: sql<number>`count(*)::int` })
          .from(e)
          .innerJoin(books, eq(books.id, e.bookId))
          .where(visible)
          .groupBy(e.job);
    const { leaseUntil, lastSync, ...rest } = account;
    return {
      ...rest,
      jobs: Object.fromEntries(jobs.map((x) => [x.job, x.n])),
      lastSync: lastSync?.toISOString() ?? null,
      running: !!leaseUntil && leaseUntil > new Date(),
    };
  }
  async edit(userId: number, bookId: number, dto: UpdateArticleDto) {
    await this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(e)
        .set({
          archived: dto.archived ?? undefined,
          archivedVersion: dto.archived == null ? undefined : sql`${e.archivedVersion}+1`,
          archivedUpdatedAt: dto.archived == null ? undefined : new Date(),
          favoriteVersion: dto.favorite == null ? undefined : sql`${e.favoriteVersion}+1`,
          favoriteUpdatedAt: dto.favorite == null ? undefined : new Date(),
          favorite: dto.favorite ?? undefined,
          tags: dto.tags ? [...new Set(dto.tags.map((t) => t.trim()).filter(Boolean))].sort() : undefined,
          dirty: true,
          revision: sql`${e.revision}+1`,
        })
        .where(scope(userId, bookId))
        .returning({ id: e.bookId });
      if (!updated) throw new ForbiddenException();
      if (dto.archived === false)
        await tx
          .update(status)
          .set({ status: 'unread', source: 'auto', finishedAt: null })
          .where(and(eq(status.userId, userId), eq(status.bookId, bookId), eq(status.status, 'read')));
    });
  }
  async due(after: number) {
    return this.db
      .select({ userId: c.userId })
      .from(c)
      .innerJoin(users, eq(users.id, c.userId))
      .leftJoin(userPermissions, and(eq(userPermissions.userId, c.userId), eq(userPermissions.permissionName, Permission.WallabagSync)))
      .where(
        and(
          gt(c.userId, after),
          eq(users.active, true),
          or(eq(users.isSuperuser, true), eq(userPermissions.permissionName, Permission.WallabagSync)),
          available(),
        ),
      )
      .orderBy(c.userId)
      .limit(25);
  }
  async claim(userId: number) {
    const [row] = await this.db
      .update(c)
      .set({ workerToken: randomUUID(), leaseUntil: lease(), processed: 0, failed: 0, error: null })
      .where(and(eq(c.userId, userId), available()))
      .returning();
    if (!row) throw new ConflictException('Connect Wallabag or wait for the current sync');
    return row;
  }
  async progress(
    account: Connection,
    changes: Partial<
      Pick<Connection, 'metadataVersion' | 'credentials' | 'checkpoint' | 'lastSync' | 'lastFull' | 'processed' | 'total' | 'failed' | 'error'>
    >,
    done = false,
  ) {
    if (!account.workerToken) throw new ConflictException('Missing Wallabag lease');
    const [claimed] = await this.db
      .update(c)
      .set({ ...changes, workerToken: done ? null : account.workerToken, leaseUntil: done ? null : lease() })
      .where(and(eq(c.userId, account.userId), eq(c.workerToken, account.workerToken), gt(c.leaseUntil, new Date())))
      .returning({ userId: c.userId });
    if (!claimed) throw new ConflictException('Wallabag lease expired');
  }
  async folder(account: Connection) {
    const [folder] = await this.db.select().from(libraryFolders).where(eq(libraryFolders.libraryId, account.libraryId)).limit(1);
    if (!folder) throw new NotFoundException('Articles folder missing');
    return folder;
  }
  missingHashes(account: Connection, after: number) {
    return this.db
      .select({ id: bookFiles.id, bookId: e.bookId, path: bookFiles.absolutePath })
      .from(e)
      .innerJoin(books, eq(books.id, e.bookId))
      .innerJoin(bookFiles, eq(bookFiles.id, books.primaryFileId))
      .where(and(eq(e.userId, account.userId), eq(books.libraryId, account.libraryId), isNull(bookFiles.fileHash), gt(e.bookId, after)))
      .orderBy(e.bookId)
      .limit(50);
  }
  async saveHashes(account: Connection, hashes: { id: number; hash: string }[]) {
    if (!hashes.length) return;
    const values = sql.join(
      hashes.map((row) => sql`(${row.id}::int,${row.hash}::text)`),
      sql`, `,
    );
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`update ${bookFiles} f set file_hash=v.hash
        from (values ${values}) as v(id,hash), ${books} b, ${e} a
        where f.id=v.id and f.file_hash is null and f.id=b.primary_file_id
          and b.id=a.book_id and a.user_id=${account.userId} and b.library_id=${account.libraryId}`);
      await bumpKoreaderHashRevisions(tx, [account.libraryId]);
    });
  }
  async batch(userId: number, ids: number[]) {
    return this.db
      .select({ ...entrySummary })
      .from(e)
      .where(and(eq(e.userId, userId), inArray(e.remoteId, ids)));
  }
  async saveSource(userId: number, bookId: number, source: StoredEntry['source'], savedHtml?: string | null, leadImage?: string | null) {
    await this.db
      .update(e)
      .set({ source, savedHtml, leadImage, job: 'queued', claimToken: null, staged: null, nextRun: new Date(), attempts: 0 })
      .where(scope(userId, bookId));
  }
  async markSeen(userId: number, ids: number[], seen: Date) {
    if (ids.length)
      await this.db
        .update(e)
        .set({ seen })
        .where(and(eq(e.userId, userId), inArray(e.bookId, ids)));
  }
  async pending(userId: number, after: number, unseenBefore?: Date) {
    return this.db
      .select({ ...entrySummary })
      .from(e)
      .where(and(eq(e.userId, userId), gt(e.bookId, after), unseenBefore ? lt(e.seen, unseenBefore) : eq(e.dirty, true)))
      .orderBy(e.bookId)
      .limit(25);
  }
  async captureFinished(userId: number) {
    await this.db
      .update(e)
      .set({
        archived: true,
        archivedVersion: sql`${e.archivedVersion}+1`,
        archivedUpdatedAt: new Date(),
        dirty: true,
        revision: sql`${e.revision}+1`,
      })
      .from(status)
      .where(and(statusJoin, eq(e.userId, userId), eq(e.archived, false), eq(status.status, 'read')));
  }
  async remove(account: Connection, item: StoredEntry) {
    return this.db.transaction(async (tx) => {
      const where = and(
        eq(books.libraryId, account.libraryId),
        eq(books.id, item.bookId),
        sql`exists(select 1 from ${e} where ${scope(account.userId, item.bookId)})`,
      )!;
      await writeKoboTombstones(tx, where);
      const deleted = await tx.delete(books).where(where).returning({ id: books.id });
      if (deleted.length) await bumpKoreaderHashRevisions(tx, [account.libraryId]);
      return deleted.length > 0;
    });
  }
  async store(
    account: Connection,
    previous: StoredEntry | undefined,
    entry: Pick<StoredEntry, 'remoteId' | 'title' | 'source' | 'digest' | 'savedHtml' | 'leadImage'>,
    state: ArticleState,
    seen: Date,
    folder: Awaited<ReturnType<WallabagRepository['folder']>>,
  ) {
    await this.db.transaction(async (tx) => {
      const { userId, libraryId } = account;
      const values = { ...entry, ...state, base: state, dirty: false, seen };
      if (!previous) {
        const [book] = await tx
          .insert(books)
          .values({ libraryId, libraryFolderId: folder.id, folderPath: join(folder.path, String(entry.remoteId)), status: 'processing' })
          .returning({ id: books.id });
        await tx.insert(bookMetadata).values({ bookId: book.id, title: entry.title });
        await refreshSortTitlesForBooks(tx, [book.id]);
        await tx.insert(e).values({ ...values, userId, bookId: book.id });
        return;
      }
      const changed = entry.digest !== previous.digest || entry.leadImage !== previous.leadImage || !isDeepStrictEqual(entry.source, previous.source);
      const [row] = await tx
        .update(e)
        .set({
          ...values,
          ...(state.favorite !== previous.favorite ? { favoriteVersion: sql`${e.favoriteVersion}+1`, favoriteUpdatedAt: null } : {}),
          ...(state.archived !== previous.archived ? { archivedVersion: sql`${e.archivedVersion}+1`, archivedUpdatedAt: null } : {}),
          ...(changed ? { job: 'queued' as const, attempts: 0, nextRun: new Date(), claimToken: null, staged: null } : {}),
        })
        .where(and(scope(userId, previous.bookId), eq(e.revision, previous.revision)))
        .returning({ id: e.bookId });
      if (!row) throw new ConflictException('Article changed during sync');
      if (previous.archived && !state.archived)
        await tx
          .update(status)
          .set({ status: 'unread', source: 'auto', finishedAt: null })
          .where(and(eq(status.userId, userId), eq(status.bookId, previous.bookId), eq(status.status, 'read')));
    });
  }
}
