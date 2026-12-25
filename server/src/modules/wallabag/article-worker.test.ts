import { ArticlePreview } from './article-preview';
import { ArticleBrowse } from './article-browse';
import { mkdtemp, rm, stat, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq } from 'drizzle-orm';
import { Permission } from '@bookorbit/types';
import * as schema from '../../db/schema';
import {
  books,
  users,
  wallabagEntries as e,
  wallabagConnections as c,
  annotations,
  annotationPositions,
  readingProgress,
  articleRevisions,
  bookFiles,
} from '../../db/schema';
import { BookCoverStore } from '../book-cover-store/book-cover-store.service';
import { BookCoverStoreRepository } from '../book-cover-store/book-cover-store.repository';
import { BookCoverEventsService } from '../book-cover-store/book-cover-events.service';
import { FileLockService } from '../../common/services/file-lock.service';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { LibraryScopeRepository } from '../../common/library-scope/library-scope.repository';
import type { RequestUser } from '../../common/types/request-user';
import { MetadataService } from '../metadata/metadata.service';
import { WallabagRepository } from './wallabag.repository';
import { ArticleWorker } from './article-worker';
import { ArticleRecovery, readChapter } from './article-recovery';
import { ArticleMetadata } from './article-metadata';
import { DetectionRepository } from './detection/detection.repository';
import { ArticleAuthorFeature } from './detection/article-author.feature';
import { ArticleDetectionService } from './detection/article-detection.service';

// Opt in only against a freshly migrated, isolated test database.
const connectionString = process.env.ARTICLE_TEST_DATABASE_URL;
it.skipIf(!connectionString)(
  'processes archived articles, rejects stale reviews, preserves file identities and gates access',
  async () => {
    const pool = new Pool({ connectionString });
    const db = drizzle(pool, { schema });
    const root = await mkdtemp(join(tmpdir(), 'article-recovery-'));
    const libraries = new LibraryScopeService(new LibraryScopeRepository(db));
    const repo = new WallabagRepository(db, libraries);
    const [account] = await db.insert(users).values({ name: 'Test', username: randomUUID(), passwordHash: 'test', isSuperuser: true }).returning();
    const userId = account.id;
    const actor = {
      ...account,
      contentFilters: { includeTagIds: [], includeGenreIds: [], excludeTagIds: [], excludeGenreIds: [] },
      permissions: [],
    } as unknown as RequestUser;
    const recovery = new ArticleRecovery(db);
    const shared = Object.assign(Object.create(MetadataService.prototype), { db }) as MetadataService;
    const metadata = new ArticleMetadata(db, shared, libraries);
    const owners = { findByIdWithPermissions: () => Promise.resolve(actor) } as never;
    const detectionRepo = new DetectionRepository(db, owners, shared, libraries);
    const submit = vi.fn();
    const detection = new ArticleDetectionService(detectionRepo, { request: submit } as never);
    const covers = new BookCoverStore(
      new ConfigService({ storage: { appDataPath: root } }),
      new BookCoverStoreRepository(db),
      new BookCoverEventsService(),
      new FileLockService(),
    );
    const entry = {
      id: 9,
      url: 'https://example.org/articles/test',
      published_by: ['A Writer'],
      title: 'Original',
      content: '<p>A memorable passage.</p>',
      published_at: '2024-02-01',
      language: 'en',
    };
    const get = vi.fn().mockResolvedValue(entry);
    const worker = new ArticleWorker(db, repo, { open: () => ({ get }) } as never, owners, metadata, covers, recovery, detection);
    const state = { archived: true, favorite: true, tags: ['saved'] };
    const list = () => repo.list(actor, { includePending: true });
    try {
      await repo.connect(userId, root, { credentials: 'unused', url: 'https://example.org', remoteUser: 'test' });
      const [conn] = await db.select().from(c).where(eq(c.userId, userId));
      const folder = await repo.folder(conn);
      const key = {
        ...actor,
        isSuperuser: false,
        credential: { kind: 'api_key', ownerIsSuperuser: true, libraryIds: null, access: 'read' },
      } as RequestUser;
      await expect(repo.list(key, {})).rejects.toThrow(/Wallabag/);
      const browser = new ArticleBrowse(db, repo);
      expect(await browser.countVisible(actor)).toBe(0);
      key.permissions = [Permission.WallabagSync];
      expect((await repo.access(key)).libraryAllowed).toBe(true);
      expect((await repo.access(key)).downloadAllowed).toBe(false);
      await expect(repo.list({ ...key, credential: { ...key.credential, libraryIds: [] } as RequestUser['credential'] }, {})).rejects.toThrow(
        /access/,
      );
      await repo.store(
        conn,
        undefined,
        { remoteId: 9, title: 'Original', digest: 'legacy', source: null, savedHtml: null, leadImage: null },
        state,
        new Date(),
        folder,
      );
      expect((await repo.list(actor, {})).articles).toHaveLength(0);
      expect(await browser.countVisible(actor)).toBe(1);
      expect(await browser.countVisible(key)).toBe(1);
      expect(await browser.countVisible({ ...key, permissions: [] })).toBe(0);
      expect(await browser.countVisible({ ...key, credential: { ...key.credential, libraryIds: [] } as RequestUser['credential'] })).toBe(0);
      await worker.control(userId, 'pause');
      await worker.process();
      expect(get).not.toHaveBeenCalled();
      await worker.control(userId, 'resume');
      await worker.process();
      const article = (await list()).articles[0];
      expect(article).toMatchObject({
        job: 'ready',
        epubReady: true,
        archived: true,
        favorite: true,
        language: 'en',
        publishedDate: '2024-02-01',
        authors: [{ name: 'A Writer' }],
      });
      expect(await covers.resolve(article.bookId, { variant: 'thumbnail' })).toBeTruthy();
      expect(get).toHaveBeenCalledTimes(1);
      const { bookId, fileId } = article;
      const path = async () => (await db.select().from(bookFiles).where(eq(bookFiles.id, fileId)))[0].absolutePath;
      const first = await path();
      expect(await readChapter(first)).toContain('A memorable passage.');
      const indexer = new ArticlePreview(db, covers);
      await indexer.prepare();
      expect(await browser.detail(actor, bookId)).toMatchObject({ readingMinutes: 1, firstPage: 'A memorable passage.', useFirstPage: true });
      await db
        .update(schema.bookMetadata)
        .set({ lockedFields: ['cover'] })
        .where(eq(schema.bookMetadata.bookId, bookId));
      expect((await browser.detail(actor, bookId)).useFirstPage).toBe(false);
      await db.update(schema.bookMetadata).set({ lockedFields: [], coverSource: 'custom' }).where(eq(schema.bookMetadata.bookId, bookId));
      expect((await browser.detail(actor, bookId)).useFirstPage).toBe(false);
      await db.update(schema.bookMetadata).set({ coverSource: 'extracted' }).where(eq(schema.bookMetadata.bookId, bookId));
      expect((await browser.browse(actor, { minMinutes: 2 })).total).toBe(0);
      expect((await browser.browse(actor, { maxMinutes: 1 })).total).toBe(1);
      await indexer.prepare();
      expect(await path()).toBe(first);
      await worker.change(userId, bookId, false);
      await worker.process();
      expect(await path()).toBe(first);
      expect(article.coverUpdatedAt).toBeTruthy();
      await metadata.edit(userId, bookId, { publisher: 'Example Press', rule: 'path', aliases: ['EP'], title: 'My title' });
      await worker.process();
      expect((await list()).articles[0]).toMatchObject({ fileId, bookId, publisher: 'Example Press', title: 'My title', job: 'ready' });
      const [q] = await db.insert(annotations).values({ userId, bookId, text: 'A memorable passage.' }).returning();
      await db.insert(readingProgress).values({ userId, bookFileId: fileId, percentage: 63 });
      const active = await path();
      await indexer.prepare();
      await db
        .update(e)
        .set({ savedHtml: '<p>A memorable passage.</p><p>A memorable passage.</p>', digest: 'updated', job: 'queued', nextRun: new Date() })
        .where(eq(e.bookId, bookId));
      await worker.process();
      expect(await path()).toBe(active);
      expect((await list()).articles[0].job).toBe('review');
      expect(await browser.detail(actor, bookId)).toMatchObject({ firstPage: 'A memorable passage.', previewPending: false, progress: 63 });
      const review = await recovery.preview(userId, bookId);
      expect(review.positions[0].matches).toHaveLength(2);
      expect(review.resume?.matched).toBeNull();
      await db.update(readingProgress).set({ percentage: 64 }).where(eq(readingProgress.bookFileId, fileId));
      await expect(recovery.promote(userId, bookId, null, { token: review.token })).rejects.toThrow(/Refresh/);
      const next = await recovery.preview(userId, bookId);
      await expect(recovery.promote(userId, bookId, null, { token: next.token, resumeAt: 5 })).rejects.toThrow(/passage/);
      expect(await path()).toBe(active);
      const at = next.positions[0].matches[1];
      await recovery.promote(userId, bookId, null, { token: next.token, choices: [{ id: q.id, at }], resumeAt: at });
      expect(await path()).not.toBe(active);
      expect((await stat(active)).size).toBeGreaterThan(0);
      expect((await db.select().from(articleRevisions).where(eq(articleRevisions.bookId, bookId))).length).toBe(2);
      expect((await db.select().from(annotationPositions).where(eq(annotationPositions.annotationId, q.id))).map((x) => x.format).sort()).toEqual([
        'cfi',
        'xpointer',
      ]);
      expect((await db.select().from(readingProgress).where(eq(readingProgress.bookFileId, fileId)))[0]).toMatchObject({
        percentage: 64,
        cfi: expect.any(String),
      });
      const accepted = await path();
      expect(await browser.detail(actor, bookId)).toMatchObject({ firstPage: null, previewPending: true });
      await indexer.prepare();
      expect(await browser.detail(actor, bookId)).toMatchObject({ firstPage: 'A memorable passage. A memorable passage.', previewPending: false });
      await db
        .update(e)
        .set({ savedHtml: '<p>An unrelated passage.</p>', digest: 'other', job: 'queued', nextRun: new Date() })
        .where(eq(e.bookId, bookId));
      await worker.process();
      const absent = await recovery.preview(userId, bookId);
      expect(absent.positions[0].matches).toEqual([]);
      await worker.change(userId, bookId, true);
      expect(await path()).toBe(accepted);
      const source = { url: 'https://example.org/articles/next', site: 'example.org', authors: [], publishedAt: null, language: null };
      await repo.store(
        conn,
        undefined,
        { remoteId: 10, title: 'Next', digest: 'next', savedHtml: '<p>By Jo Writer</p><p>New.</p><p>Private remainder</p>', source, leadImage: null },
        { ...state, archived: false },
        new Date(),
        folder,
      );
      await worker.process();
      const second = (await list()).articles[0];
      expect(second).toMatchObject({ title: 'Next', publisher: 'Example Press', job: 'ready' });
      await metadata.edit(userId, second.bookId, { publisher: 'My own publisher' });
      await worker.process();
      expect((await list()).articles[0].publisher).toBe('My own publisher');
      // A mock provider receives the selected evidence. Publication requires a separate human decision.
      const [collection] = await db.insert(schema.collections).values({ userId, name: 'Research' }).returning();
      await db.insert(schema.collectionBooks).values([bookId, second.bookId].map((bookId) => ({ collectionId: collection.id, bookId })));
      expect((await list()).articles.every((a) => a.collections?.[0]?.id === collection.id)).toBe(true);
      const ref = submit.mock.calls[0][0].subjectRef;
      const feature = new ArticleAuthorFeature(detectionRepo, {} as never);
      const subject = await feature.resolveSubject(ref);
      const complete = vi.fn().mockResolvedValue({ json: { excerpt: 1, names: ['Jo Writer'], imageCredit: '' } });
      const credit = await feature.steps[0].run({ subject, job: { subjectRef: ref }, complete } as never, { id: 'credit' });
      expect(JSON.parse(complete.mock.calls[0][0].user)).toEqual({ paragraph: 'New.', excerpts: [{ number: 1, text: 'By Jo Writer' }] });
      await feature.assemble({ subject, results: () => new Map([['credit', credit]]) } as never);
      expect((await list()).articles[0].authors).toEqual([]);
      expect((await detection.list(actor, 0)).items[0]).toMatchObject({ state: 'review', names: ['Jo Writer'] });
      await expect(detection.list(key, 0)).rejects.toThrow();
      await detection.review(actor, second.bookId, ref.key, 'approve', ['Jo Writer']);
      await worker.process();
      expect((await list()).articles[0]).toMatchObject({ authors: [{ name: 'Jo Writer' }], lockedFields: expect.arrayContaining(['authors']) });
      expect((await detection.list(actor, 0)).items).toEqual([]);
      // Interrupt after a valid stage has been registered but before promotion.
      const interrupt = vi.spyOn(recovery, 'promote').mockRejectedValueOnce(new Error('interrupt'));
      await metadata.edit(userId, second.bookId, { language: 'it' });
      await worker.process();
      interrupt.mockRestore();
      const [pending] = await db.select().from(e).where(eq(e.bookId, second.bookId));
      expect(pending.job).toBe('queued');
      expect(pending.staged?.path).toBeTruthy();
      const liveSecond = async () => (await db.select().from(bookFiles).where(eq(bookFiles.id, second.fileId)))[0].absolutePath;
      const previousPath = await liveSecond();
      expect(previousPath).not.toBe(pending.staged?.path);
      await db.update(e).set({ nextRun: new Date() }).where(eq(e.bookId, second.bookId));
      await worker.process();
      expect(await liveSecond()).toBe(pending.staged?.path);
      expect(await readChapter(previousPath)).toContain('New.');
      // A vanished file with a saved passage stays unavailable until manual acceptance.
      const copy = await liveSecond();
      await db.insert(annotations).values({ userId, bookId: second.bookId, text: 'New.' });
      await rename(copy, copy + '.backup');
      await db.update(e).set({ nextRun: new Date() }).where(eq(e.bookId, second.bookId));
      await worker.process();
      expect((await list()).articles[0]).toMatchObject({ bookId: second.bookId, job: 'review', epubReady: false });
      expect((await repo.list(actor, {})).articles.map((x) => x.bookId)).not.toContain(second.bookId);
      const recoveryView = await recovery.preview(userId, second.bookId);
      expect(recoveryView.positions[0].matches).toHaveLength(1);
      await recovery.promote(userId, second.bookId, null, { token: recoveryView.token });
      expect((await list()).articles[0]).toMatchObject({ fileId: second.fileId, job: 'ready', epubReady: true });
      expect(await readChapter(await liveSecond())).toEqual(await readChapter(copy + '.backup'));
      // Page boundaries must not hide or duplicate archived pending entries.
      for (let id = 20; id < 51; id++) {
        await repo.store(
          conn,
          undefined,
          { remoteId: id, title: 'Pending ' + id, digest: 'page' + id, savedHtml: '<p>Text</p>', source, leadImage: null },
          state,
          new Date(),
          folder,
        );
      }
      const firstPage = await list();
      expect(firstPage.hasMore).toBe(true);
      expect(firstPage.status?.jobs?.queued).toBe(31);
      const secondPage = await repo.list(actor, { includePending: true, before: firstPage.articles.at(-1)!.bookId });
      expect(secondPage.hasMore).toBe(false);
      expect(new Set([...firstPage.articles, ...secondPage.articles].map((x) => x.bookId)).size).toBe(33);
      expect((await repo.list(actor, {})).articles).toHaveLength(2);
      const initial = article.authors![0];
      await db.update(schema.authors).set({ sortName: 'Writer, A' }).where(eq(schema.authors.id, initial.id));
      const aliasBook = firstPage.articles[0];
      await db
        .update(e)
        .set({ source: { ...source, authors: ['Writer, A'] }, nextRun: new Date(0) })
        .where(eq(e.bookId, aliasBook.bookId));
      await worker.process();
      expect((await list()).articles[0].authors).toEqual([initial]);
      const lease = await repo.claim(userId);
      await expect(repo.progress({ ...lease, workerToken: 'stale' }, { lastSync: new Date() }, true)).rejects.toThrow(/lease expired/);
      await repo.progress(lease, {}, true);
      expect((await db.select().from(c).where(eq(c.userId, userId)))[0]).toMatchObject({ lastSync: null, lastFull: null, checkpoint: null });
    } finally {
      const [conn] = await db.select().from(c).where(eq(c.userId, userId));
      if (conn) {
        await db.delete(books).where(eq(books.libraryId, conn.libraryId));
        await db.delete(schema.libraries).where(eq(schema.libraries.id, conn.libraryId));
      }
      await db.delete(users).where(eq(users.id, userId));
      await pool.end();
      await rm(root, { recursive: true, force: true });
    }
  },
  30000,
);
