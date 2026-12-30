import { ConflictException, ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { ConfigType } from '@nestjs/config';
import { load } from 'cheerio';
import { Open } from 'unzipper';
import { mkdir, writeFile, rename, stat, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, lt, lte, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Permission } from '@bookorbit/types';
import { storageConfig } from '../../config/config';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  reportEditions as e,
  reportIssues as i,
  reportDefaults as d,
  reportCleanup as cleanup,
  reportDrafts,
  books,
  bookFiles,
  users,
  userPermissions,
} from '../../db/schema';
import { computeFileHash } from '../../common/utils/file-hash.utils';
import { bumpKoreaderHashRevisions } from '../../db/book-file-hash-history';
import { articleEpub } from '../../common/articles/article-epub';
import { articleTitleCard } from '../../common/articles/article-cover';
import { USER_DELETED, UserEventsService } from '../user/user-events.service';
import { UserService } from '../user/user.service';
import { ReportAccess } from './report-access.service';
import { ReportRenderService } from './report-render.service';

type Edition = typeof e.$inferSelect;
const claim = (row: Edition) =>
  and(eq(e.userId, row.userId), eq(e.bookId, row.bookId), eq(e.status, 'processing'), eq(e.claimToken, row.claimToken!));
@Injectable()
export class ReportWorker {
  private readonly logger = new Logger(ReportWorker.name);
  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
    private readonly renderer: ReportRenderService,
    private readonly usersService: UserService,
    private readonly access: ReportAccess,
    private readonly events: UserEventsService,
  ) {}
  onModuleInit() {
    this.events.on(USER_DELETED, this.accountRemoved);
  }
  onModuleDestroy() {
    this.events.off(USER_DELETED, this.accountRemoved);
  }
  private readonly accountRemoved = (userId: number) => {
    if (!Number.isSafeInteger(userId) || userId < 1) return;
    const start = Date.now();
    this.logger.log('[report.purge] [start] userId=' + userId + ' - removing account files');
    void rm(join(this.storage.appDataPath, 'reports', String(userId)), { recursive: true, force: true })
      .then(() => {
        this.logger.log('[report.purge] [end] userId=' + userId + ' durationMs=' + (Date.now() - start) + ' removed=true - account files removed');
      })
      .catch(() => {
        this.logger.warn(
          '[report.purge] [fail] userId=' +
            userId +
            ' durationMs=' +
            (Date.now() - start) +
            ' errorClass=CleanupError error="cleanup failed" - check account directory',
        );
      });
  };
  private folder(userId: number, bookId: number) {
    return join(this.storage.appDataPath, 'reports', String(userId), String(bookId));
  }
  private async take() {
    return this.db.transaction(async (tx) => {
      const [item] = await tx
        .select({ bookId: e.bookId, userId: e.userId })
        .from(e)
        .innerJoin(users, eq(users.id, e.userId))
        .where(
          and(
            inArray(e.status, ['processing', 'queued']),
            lte(e.nextRun, new Date()),
            eq(users.active, true),
            sql`(${users.isSuperuser} or exists (select 1 from ${userPermissions} where ${userPermissions.userId}=${e.userId} and ${userPermissions.permissionName}=${Permission.ArticleImport}))`,
          ),
        )
        .orderBy(e.nextRun, e.bookId)
        .limit(1)
        .for('update', { of: e, skipLocked: true });
      if (!item) return;
      const [row] = await tx
        .update(e)
        .set({ status: 'processing', claimToken: randomUUID(), nextRun: new Date(Date.now() + 180000) })
        .where(and(eq(e.userId, item.userId), eq(e.bookId, item.bookId)))
        .returning();
      return row;
    });
  }
  @Cron('*/5 * * * * *', { waitForCompletion: true })
  async process() {
    if (this.storage.pauseReportImports) return;
    const start = Date.now();
    for (let n = 0; n < 8 && Date.now() - start < 25000; n++) {
      const row = await this.take();
      if (!row) return;
      const ids = 'userId=' + row.userId + ' bookId=' + row.bookId,
        started = Date.now();
      this.logger.log('[report.prepare] [start] ' + ids + ' - preparing EPUB');
      try {
        await this.publish(row);
        this.logger.log('[report.prepare] [end] ' + ids + ' durationMs=' + (Date.now() - started) + ' ready=true - published');
      } catch (error) {
        const attempts = row.attempts + 1;
        await this.db
          .update(e)
          .set({
            status: attempts >= 4 ? 'failed' : 'queued',
            attempts,
            nextRun: new Date(Date.now() + 30000 * 2 ** attempts),
            claimToken: null,
            warnings: ['Preparation failed. Check the document and retry.'],
          })
          .where(claim(row));
        this.logger.warn(
          '[report.prepare] [fail] ' +
            ids +
            ' durationMs=' +
            (Date.now() - started) +
            ' errorClass=' +
            (error instanceof Error ? error.constructor.name : 'Unknown') +
            ' error="preparation failed" - job deferred',
        );
      }
    }
  }
  private async publish(row: Edition) {
    const { userId, bookId, issueId, edition } = row;
    const actor = await this.usersService.findByIdWithPermissions(userId);
    if (!actor) throw new ForbiddenException();
    const library = await this.access.writable(actor);
    if (!library) throw new ForbiddenException();
    const [issue] = await this.db
      .select()
      .from(i)
      .where(and(eq(i.userId, userId), eq(i.id, issueId)));
    const { html, warnings } = await this.renderer.render({ body: row.body, format: row.format, sourceUrl: row.sourceUrl ?? undefined });
    const $ = load(html, {}, false);
    const images = new Map<number, { data: Buffer; mime: string }>();
    $('img').each((index, node) => {
      const data = $(node).attr('src')?.split(',')[1];
      if (data) images.set(index, { mime: 'image/png', data: Buffer.from(data, 'base64') });
      $(node).removeAttr('src');
    });
    const title = row.title + ' (edition ' + edition + ')';
    const file = await articleEpub('bookorbit-report-' + bookId, title, $.html(), row.sourceUrl ?? '', {
      images,
      technical: true,
      submittedAt: row.submittedAt,
      byline: [],
      publisher: row.source,
      language: null,
      publishedDate: issue.issueDate,
      cover: await articleTitleCard(title, row.source),
    });
    const [stillClaimed] = await this.db.select({ id: e.bookId }).from(e).where(claim(row));
    if (!stillClaimed) throw new ConflictException();
    const folder = this.folder(userId, bookId);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const stage = join(folder, row.claimToken + '.part'),
      name = 'report-' + issueId + '-edition-' + edition + '.epub',
      path = join(folder, name);
    try {
      await writeFile(stage, file, { mode: 0o600 });
      const zip = await Open.file(stage);
      if (!zip.files.some((f) => f.path === 'article.xhtml' && f.uncompressedSize > 0)) throw new ConflictException();
      const info = await stat(stage, { bigint: true }),
        fileHash = await computeFileHash(stage);
      await this.db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(i)
          .where(and(eq(i.userId, userId), eq(i.id, issueId)))
          .for('update');
        if (!locked) throw new ConflictException();
        const [valid] = await tx.update(e).set({ status: 'ready', warnings, claimToken: null }).where(claim(row)).returning({ id: e.bookId });
        if (!valid) throw new ConflictException();
        await rename(stage, path);
        const [created] = await tx
          .insert(bookFiles)
          .values({
            bookId,
            format: 'epub',
            libraryFolderId: library.folderId,
            absolutePath: path,
            relPath: join(String(bookId), name),
            ino: info.ino,
            mtime: info.mtime,
            sizeBytes: Number(info.size),
            fileHash,
          })
          .returning({ id: bookFiles.id });
        const [updated] = await tx
          .update(books)
          .set({ primaryFileId: created.id, status: 'present', updatedAt: new Date() })
          .where(and(eq(books.id, bookId), eq(books.libraryId, library.libraryId)))
          .returning({ id: books.id });
        if (!updated) throw new ConflictException();
        if (edition > locked.restoreBarrier)
          await tx
            .insert(d)
            .values({ userId, issueId, edition })
            .onConflictDoUpdate({ target: d.issueId, set: { edition }, setWhere: and(eq(d.userId, userId), lt(d.edition, edition)) });
        await bumpKoreaderHashRevisions(tx, [library.libraryId]);
      });
      for (const item of await readdir(folder)) if (/^[a-f0-9-]{36}\.part$/.test(item)) await rm(join(folder, item), { force: true });
    } finally {
      await rm(stage, { force: true });
    }
  }
  @Cron('0 * * * * *', { waitForCompletion: true })
  async cleanup() {
    await this.db.delete(reportDrafts).where(lt(reportDrafts.expiresAt, new Date()));
    const rows = await this.db.select().from(cleanup).orderBy(cleanup.id).limit(32);
    for (const row of rows) {
      const start = Date.now(),
        ids = 'userId=' + row.userId + ' bookId=' + row.bookId;
      this.logger.log('[report.cleanup] [start] ' + ids + ' - removing files');
      try {
        const [retained] = await this.db.select({ id: books.id }).from(books).where(eq(books.id, row.bookId));
        if (retained) continue;
        await rm(this.folder(row.userId, row.bookId), { recursive: true, force: true });
        await this.db.delete(cleanup).where(and(eq(cleanup.userId, row.userId), eq(cleanup.id, row.id)));
        this.logger.log('[report.cleanup] [end] ' + ids + ' durationMs=' + (Date.now() - start) + ' removed=true - removed files');
      } catch {
        this.logger.warn(
          '[report.cleanup] [fail] ' + ids + ' durationMs=' + (Date.now() - start) + ' errorClass=CleanupError error="cleanup failed" - will retry',
        );
      }
    }
  }
}
