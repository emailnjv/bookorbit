import { Inject, Injectable, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Permission, type ArticlePage, type ArticleState } from '@bookorbit/types';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, lt, gt, or, isNull, sql, desc, ilike, arrayContains, inArray } from 'drizzle-orm';
import { bumpKoreaderHashRevisions, recordBookFileHashHistory } from '../../db/book-file-hash-history';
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
const available = () => or(isNull(c.leaseUntil), lt(c.leaseUntil, new Date()));
const lease = () => new Date(Date.now() + 10 * 60000);
const statusJoin = and(eq(e.bookId, status.bookId), eq(e.userId, status.userId));
const scope = (userId: number, bookId: number) => and(eq(e.userId, userId), eq(e.bookId, bookId));
@Injectable()
export class WallabagRepository {
  constructor(@Inject(DB) private readonly db: Db) {}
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
  async list(userId: number, dto: ListArticlesDto): Promise<ArticlePage> {
    const [account] = await this.db
      .select({
        url: c.url,
        lastSync: c.lastSync,
        leaseUntil: c.leaseUntil,
        processed: c.processed,
        failed: c.failed,
        total: c.total,
        error: c.error,
      })
      .from(c)
      .where(eq(c.userId, userId));
    if (!account) return { status: null, articles: [], hasMore: false };
    const rows = await this.db
      .select({
        bookId: e.bookId,
        fileId: sql<number>`${books.primaryFileId}`,
        title: e.title,
        archived: e.archived,
        favorite: e.favorite,
        tags: e.tags,
      })
      .from(e)
      .innerJoin(books, eq(e.bookId, books.id))
      .where(
        and(
          eq(e.userId, userId),
          dto.before ? lt(e.bookId, dto.before) : undefined,
          dto.q ? ilike(e.title, '%' + dto.q + '%') : undefined,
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
    const { leaseUntil, lastSync, ...rest } = account;
    return {
      articles: rows.slice(0, 30),
      hasMore: rows.length > 30,
      status: { ...rest, lastSync: lastSync?.toISOString() ?? null, running: !!leaseUntil && leaseUntil > new Date() },
    };
  }
  async edit(userId: number, bookId: number, dto: UpdateArticleDto) {
    await this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(e)
        .set({
          archived: dto.archived ?? undefined,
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
      .set({ leaseUntil: lease(), processed: 0, failed: 0, error: null })
      .where(and(eq(c.userId, userId), available()))
      .returning();
    if (!row) throw new ConflictException('Connect Wallabag or wait for the current sync');
    return row;
  }
  async progress(
    userId: number,
    changes: Partial<Pick<Connection, 'credentials' | 'checkpoint' | 'lastSync' | 'lastFull' | 'processed' | 'total' | 'failed' | 'error'>>,
    done = false,
  ) {
    await this.db
      .update(c)
      .set({ ...changes, leaseUntil: done ? null : lease() })
      .where(eq(c.userId, userId));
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
      .select()
      .from(e)
      .where(and(eq(e.userId, userId), inArray(e.remoteId, ids)));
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
      .select()
      .from(e)
      .where(and(eq(e.userId, userId), gt(e.bookId, after), unseenBefore ? lt(e.seen, unseenBefore) : eq(e.dirty, true)))
      .orderBy(e.bookId)
      .limit(25);
  }
  async captureFinished(userId: number) {
    await this.db
      .update(e)
      .set({ archived: true, dirty: true, revision: sql`${e.revision}+1` })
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
    entry: Pick<StoredEntry, 'remoteId' | 'title' | 'digest'>,
    state: ArticleState,
    seen: Date,
    file?: Pick<typeof bookFiles.$inferInsert, 'absolutePath' | 'libraryFolderId' | 'sizeBytes' | 'mtime' | 'ino' | 'relPath'> & {
      folderPath: string;
      fileHash: string;
    },
  ) {
    const { userId, libraryId } = account;
    await this.db.transaction(async (tx) => {
      let bookId = previous?.bookId;
      if (file) {
        const { folderPath, ...attributes } = file;
        if (!bookId) {
          const [book] = await tx.insert(books).values({ libraryId, libraryFolderId: file.libraryFolderId, folderPath }).returning({ id: books.id });
          bookId = book.id;
          const [created] = await tx
            .insert(bookFiles)
            .values({ ...attributes, bookId, format: 'epub' })
            .returning({ id: bookFiles.id });
          await tx.update(books).set({ primaryFileId: created.id }).where(eq(books.id, bookId));
          await bumpKoreaderHashRevisions(tx, [libraryId]);
        } else {
          const [prior] = await tx
            .select({ id: bookFiles.id, hash: bookFiles.fileHash })
            .from(bookFiles)
            .where(
              and(eq(bookFiles.bookId, bookId), eq(bookFiles.libraryFolderId, file.libraryFolderId), eq(bookFiles.absolutePath, file.absolutePath)),
            )
            .limit(1);
          if (!prior) throw new NotFoundException('Article file not found');
          if (prior.hash && prior.hash !== attributes.fileHash) await recordBookFileHashHistory(tx, prior.id, prior.hash, 'rescan');
          else if (!prior.hash) await bumpKoreaderHashRevisions(tx, [libraryId]);
          await tx.update(bookFiles).set(attributes).where(eq(bookFiles.id, prior.id));
          await tx
            .update(books)
            .set({ updatedAt: new Date() })
            .where(and(eq(books.id, bookId), eq(books.libraryId, libraryId)));
        }
        await tx
          .insert(bookMetadata)
          .values({ bookId, title: entry.title })
          .onConflictDoUpdate({ target: bookMetadata.bookId, set: { title: entry.title } });
      }
      if (!bookId) throw new NotFoundException();
      const values = { ...entry, ...state, base: state, dirty: false, seen };
      if (!previous) {
        await tx.insert(e).values({ ...values, userId, bookId });
        return;
      }
      const [saved] = await tx
        .update(e)
        .set(values)
        .where(and(scope(userId, bookId), eq(e.revision, previous.revision)))
        .returning({ id: e.bookId });
      if (!saved) {
        await tx.update(e).set({ base: state, seen }).where(scope(userId, bookId));
        return;
      }
      if (previous.archived && !state.archived)
        await tx
          .update(status)
          .set({ status: 'unread', source: 'auto', finishedAt: null })
          .where(and(eq(status.userId, userId), eq(status.bookId, bookId), eq(status.status, 'read')));
    });
  }
}
