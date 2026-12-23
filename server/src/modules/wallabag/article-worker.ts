import { ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Permission } from '@bookorbit/types';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { wallabagEntries as e, wallabagConnections as c, books, bookFiles, users, userPermissions } from '../../db/schema';
import { computeFileHash } from '../../common/utils/file-hash.utils';
import { UserService } from '../user/user.service';
import { BookCoverStore } from '../book-cover-store/book-cover-store.service';
import { WallabagClientService } from './wallabag-client.service';
import { WallabagRepository, type StoredEntry } from './wallabag.repository';
import { sourceOf } from './wallabag.service';
import { ArticleRecovery, readChapter } from './article-recovery';
import { ArticleMetadata } from './article-metadata';
import { ArticleDetectionService } from './detection/article-detection.service';
import { articleEpub, embeddedImages } from './article-epub';
import { generateThumbnail } from '../metadata/lib/cover';
import { articleCover } from './article-cover';

const scope = (userId: number, id: number) => and(eq(e.userId, userId), eq(e.bookId, id));
const claimed = (row: StoredEntry) => and(scope(row.userId, row.bookId), eq(e.claimToken, row.claimToken!), eq(e.job, 'running'));
const queue = { job: 'queued' as const, claimToken: null, attempts: 0, staged: null };
const day = 86400000;

@Injectable()
export class ArticleWorker {
  private readonly logger = new Logger(ArticleWorker.name);
  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    private readonly repo: WallabagRepository,
    private readonly client: WallabagClientService,
    private readonly users: UserService,
    private readonly metadata: ArticleMetadata,
    private readonly covers: BookCoverStore,
    private readonly recovery: ArticleRecovery,
    private readonly detection: ArticleDetectionService,
  ) {}
  async control(userId: number, action: 'pause' | 'resume' | 'retry') {
    if (action === 'retry')
      await this.db
        .update(e)
        .set({ ...queue, nextRun: new Date() })
        .where(and(eq(e.userId, userId), eq(e.job, 'failed')));
    else
      await this.db
        .update(c)
        .set({ paused: action === 'pause' })
        .where(eq(c.userId, userId));
  }
  async change(userId: number, id: number, cancel: boolean) {
    const [changed] = await this.db
      .update(e)
      .set(cancel ? { job: 'cancelled', staged: null, claimToken: null } : { ...queue, nextRun: new Date() })
      .where(and(scope(userId, id), cancel ? eq(e.job, 'review') : inArray(e.job, ['failed', 'cancelled', 'review', 'ready'])))
      .returning({ id: e.bookId });
    if (!changed) throw new ConflictException('Article job changed');
  }
  private async claim() {
    return this.db.transaction(async (tx) => {
      const [item] = await tx
        .select({ user: e.userId, id: e.bookId, job: e.job })
        .from(e)
        .innerJoin(c, eq(e.userId, c.userId))
        .innerJoin(users, eq(users.id, c.userId))
        .leftJoin(userPermissions, and(eq(userPermissions.userId, c.userId), eq(userPermissions.permissionName, Permission.WallabagSync)))
        .where(
          and(
            eq(c.paused, false),
            eq(users.active, true),
            or(eq(users.isSuperuser, true), eq(userPermissions.permissionName, Permission.WallabagSync)),
            inArray(e.job, ['queued', 'running', 'ready']),
            lte(e.nextRun, new Date()),
            or(sql`${e.savedHtml} is not null`, isNull(c.leaseUntil), lt(c.leaseUntil, new Date())),
          ),
        )
        .orderBy(e.nextRun, e.bookId)
        .limit(1)
        .for('update', { of: e, skipLocked: true });
      if (!item) return;
      const [row] = await tx
        .update(e)
        .set({ job: 'running', nextRun: new Date(Date.now() + 600000), claimToken: randomUUID() })
        .where(scope(item.user, item.id))
        .returning();
      return { row, audit: item.job === 'ready' };
    });
  }
  @Cron('*/5 * * * * *', { waitForCompletion: true })
  async process() {
    const start = Date.now();
    for (let i = 0; i < 12 && Date.now() - start < 25000; i++) {
      const job = await this.claim();
      if (!job) return;
      const { row } = job;
      try {
        await this.run(row, job.audit);
      } catch (err) {
        const attempts = row.attempts + 1;
        await this.db
          .update(e)
          .set({
            job: attempts >= 4 ? 'failed' : 'queued',
            attempts,
            claimToken: null,
            nextRun: new Date(Date.now() + Math.min(3600, 30 * 2 ** attempts) * 1000),
          })
          .where(claimed(row));
        this.logger.warn(
          `[article.prepare] userId=${row.userId} bookId=${row.bookId} attempts=${attempts} errorClass=${err instanceof Error ? err.constructor.name : 'Unknown'}`,
        );
      }
    }
  }
  private async authorize(row: StoredEntry) {
    const actor = await this.users.findByIdWithPermissions(row.userId);
    if (!actor?.active) throw new ForbiddenException();
    await this.repo.assertAccess(actor, row.bookId);
    return actor;
  }
  private async hydrate(row: StoredEntry) {
    const token = randomUUID();
    const [account] = await this.db
      .update(c)
      .set({ workerToken: token, leaseUntil: new Date(Date.now() + 120000) })
      .where(and(eq(c.userId, row.userId), eq(c.paused, false), or(isNull(c.leaseUntil), lt(c.leaseUntil, new Date()))))
      .returning();
    if (!account) throw new ConflictException();
    const lease = and(eq(c.userId, row.userId), eq(c.workerToken, token));
    try {
      const api = this.client.open(account.url, account.credentials, async (credentials) => {
        await this.db.update(c).set({ credentials }).where(lease);
      });
      const entry = await api.get(row.remoteId);
      if (!entry || entry.id !== row.remoteId || !entry.content?.trim()) throw new NotFoundException('Missing saved article');
      const digest = createHash('sha256')
        .update(JSON.stringify([entry.title, entry.url, entry.content]))
        .digest('hex');
      const [fresh] = await this.db
        .update(e)
        .set({
          savedHtml: entry.content,
          leadImage: entry.preview_picture ?? null,
          title: (entry.title || entry.url).slice(0, 1000),
          source: sourceOf(entry),
          digest,
        })
        .where(and(claimed(row), eq(e.digest, row.digest)))
        .returning();
      if (!fresh) throw new ConflictException();
      return fresh;
    } finally {
      await this.db.update(c).set({ workerToken: null, leaseUntil: null }).where(lease);
    }
  }
  private async run(input: StoredEntry, audit: boolean) {
    let row = input;
    const { bookId, userId } = row;
    const actor = await this.authorize(row);
    const [current] = await this.db
      .select({ path: bookFiles.absolutePath, folder: books.folderPath, library: books.libraryId, hash: bookFiles.fileHash })
      .from(books)
      .leftJoin(bookFiles, eq(bookFiles.id, books.primaryFileId))
      .where(eq(books.id, bookId));
    if (!current) throw new NotFoundException();
    // A previous worker may have been interrupted after staging. Recheck all
    // authorities and locations in promote, using this worker's new claim.
    const stage = row.staged;
    if (
      stage &&
      stage.revision === row.revision &&
      stage.digest === row.digest &&
      stage.activeHash === current.hash &&
      (await computeFileHash(stage.path).catch(() => null)) === stage.hash
    ) {
      await this.recovery.promote(userId, bookId, row.claimToken);
      await this.detection.enqueue(userId, bookId, row.savedHtml ?? '');
      return;
    }
    if (audit && current.path && row.epubVersion) {
      const valid = await readChapter(current.path)
        .then(() => true)
        .catch(() => false);
      if (valid && (await this.covers.resolve(bookId, { medium: 'ebook', variant: 'thumbnail' }))) {
        await this.db
          .update(e)
          .set({ job: 'ready', claimToken: null, nextRun: new Date(Date.now() + day) })
          .where(claimed(row));
        return;
      }
    }
    if (!row.savedHtml?.trim()) row = await this.hydrate(row);
    const html = row.savedHtml!;
    const meta = await this.metadata.enrich(row, actor);
    const url = row.source?.url || '';
    const title = meta.title || row.title;
    const sourceVersion =
      row.digest +
      ':' +
      createHash('sha256')
        .update(row.leadImage ?? '')
        .digest('hex') +
      ':';
    const sameBody = row.epubVersion?.startsWith(row.digest + ':') || (!row.epubVersion && !input.savedHtml && input.digest === row.digest);
    const previousCover = row.epubVersion?.startsWith(sourceVersion)
      ? await this.covers.resolve(bookId, { medium: 'ebook', variant: 'thumbnail' })
      : null;
    let prepared: Buffer | undefined;
    if (!previousCover && !meta.lockedFields.includes('cover') && (!meta.coverSource || meta.coverSource === 'extracted')) {
      const image = await articleCover(title, row.source?.site ?? '', row.leadImage, html, url);
      const stored = await this.covers.saveExtracted(bookId, 'ebook', image, {
        origin: 'embedded',
        fill: { replaceOrigins: ['embedded'] },
        skipIfUnchanged: true,
      });
      if (stored && !current.path) prepared = await generateThumbnail(image);
    }
    const coverPath = previousCover ?? (await this.covers.resolve(bookId, { medium: 'ebook', variant: 'thumbnail' }));
    const cover = coverPath ? await readFile(coverPath) : prepared;
    const version =
      sourceVersion +
      createHash('sha256')
        .update(JSON.stringify([1, row.digest, title, url, meta.byline, meta.publisher, meta.language, meta.publishedDate]))
        .update(cover ?? '')
        .digest('hex');
    if (
      current.path &&
      version === row.epubVersion &&
      (await readChapter(current.path)
        .then(() => true)
        .catch(() => false))
    ) {
      await this.db
        .update(e)
        .set({ job: 'ready', claimToken: null, attempts: 0, staged: null, nextRun: new Date(Date.now() + day) })
        .where(claimed(row));
      if (!meta.byline.length && !meta.lockedFields.includes('authors')) await this.detection.enqueue(userId, bookId, html);
      return;
    }
    const images =
      sameBody && current.path
        ? await embeddedImages(current.path).catch((err: NodeJS.ErrnoException) => {
            if (err.code === 'ENOENT') return undefined;
            throw err;
          })
        : undefined;
    const bytes = await articleEpub('wallabag:' + current.library + ':' + row.remoteId, title, html, url, { ...meta, cover, images });
    await this.authorize(row);
    const path = join(current.folder, 'article-' + row.claimToken + '.epub');
    await mkdir(current.folder, { recursive: true });
    await writeFile(path, bytes, { flag: 'wx', flush: true });
    const hash = await computeFileHash(path);
    const [registered] = await this.db
      .update(e)
      .set({ staged: { path, hash, version, activeHash: current.hash, digest: row.digest, revision: row.revision } })
      .where(and(claimed(row), eq(e.revision, row.revision), eq(e.digest, row.digest)))
      .returning({ id: e.bookId });
    if (!registered) throw new ConflictException();
    await this.recovery.promote(userId, bookId, row.claimToken);
    if (!meta.byline.length && !meta.lockedFields.includes('authors')) await this.detection.enqueue(userId, bookId, html);
  }
}
