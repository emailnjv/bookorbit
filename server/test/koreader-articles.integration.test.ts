import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { Permission, type KoreaderArticlePage } from '@bookorbit/types';
import { addDateKeyDays } from '../src/common/utils/reading-daily-stats.utils';
import * as schema from '../src/db/schema';
import type { ReaderStateIsolationE2EContext } from './e2e/reader-state-isolation/reader-state-isolation-harness';

describe.runIf(!!process.env.E2E_DATABASE_URL && process.env.E2E_DATABASE_URL === process.env.DATABASE_URL)('KOReader Articles HTTP catalog', () => {
  async function login(ctx: ReaderStateIsolationE2EContext, permissions: Permission[]) {
    const harness = await import('./e2e/reader-state-isolation/reader-state-isolation-harness.js');
    const user = await harness.createUserAndLogin(ctx, { permissions: [Permission.KoreaderSync, ...permissions] });
    const username = 'article-' + randomUUID().slice(0, 8);
    const password = 'ArticleDeviceTest123';
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/koreader/credentials',
      headers: harness.authHeader(user.accessToken),
      payload: { username, password },
    });
    expect(res.statusCode, res.body).toBeLessThan(300);
    return { user, headers: { 'x-auth-user': username, 'x-auth-key': password } };
  }

  it('keeps the account streak and calendar in sync across books, private articles and offline uploads', async () => {
    const harness = await import('./e2e/reader-state-isolation/reader-state-isolation-harness.js');
    const ctx = await harness.createReaderStateIsolationE2EContext();
    try {
      const { user, headers } = await login(ctx, [Permission.ArticleImport, Permission.WallabagSync]);
      const userId = user.userId;
      const createLibrary = async () => {
        const library = await harness.createLibraryWithFolder(ctx, { name: randomUUID() });
        await harness.grantLibraryAccess(ctx, userId, library.libraryId);
        return library;
      };
      const books = await createLibrary();
      const wallabag = await createLibrary();
      const reports = await createLibrary();
      await ctx.db.insert(schema.wallabagConnections).values({
        userId,
        libraryId: wallabag.libraryId,
        url: 'https://example.org',
        remoteUser: 'test',
        credentials: 'unused',
        lastSync: new Date(),
      });
      await ctx.db.insert(schema.reportLibraries).values({ userId, libraryId: reports.libraryId, folderId: reports.libraryFolderId });
      const today = new Date().toISOString().slice(0, 10);
      const day = (offset: number) => addDateKeyDays(today, offset);
      const reading = (libraryId: number, offset: number, readingSeconds: number) => ({
        userId,
        libraryId,
        day: day(offset),
        readingSeconds,
        sessionsCount: 1,
      });
      await ctx.db
        .insert(schema.userReadingDailyStats)
        .values([
          reading(books.libraryId, -4, 120),
          reading(wallabag.libraryId, -3, 10),
          reading(books.libraryId, -2, 60),
          reading(reports.libraryId, -2, 120),
          reading(wallabag.libraryId, 0, 60),
        ]);
      const read = async (path: string, auth: Record<string, string>) => {
        const response = await ctx.app.inject({ method: 'GET', url: '/api/v1/' + path, headers: auth });
        expect(response.statusCode, response.body).toBe(200);
        if (path === 'koreader/plugin/catalog/dashboard') expect(response.headers['cache-control']).toBe('no-store');
        return response.json();
      };
      const web = harness.authHeader(user.accessToken);
      const check = async (currentStreak: number, longestStreak: number, yesterday: number) => {
        const expected = { currentStreak, longestStreak };
        const account = await read('user-statistics/reading-year', web);
        expect(account).toMatchObject(expected);
        const widget = await read('dashboard/widgets/reading-streak', web);
        expect(widget).toMatchObject({ ...expected, lastSevenDays: [false, false, true, true, true, yesterday > 0, true] });
        const device = await read('koreader/plugin/catalog/dashboard', headers);
        expect(device.readingStreak).toEqual(widget);
        expect(device.readingYear.minutes.slice(-5)).toEqual([2, 0, 3, yesterday, 1]);
      };
      await check(1, 3, 0);

      const [book] = await ctx.db
        .insert(schema.books)
        .values({ libraryId: reports.libraryId, libraryFolderId: reports.libraryFolderId, folderPath: reports.folderPath + '/weekly' })
        .returning();
      const hash = randomUUID().replaceAll('-', '');
      const [file] = await ctx.db
        .insert(schema.bookFiles)
        .values({
          bookId: book.id,
          libraryFolderId: reports.libraryFolderId,
          absolutePath: reports.folderPath + '/weekly.epub',
          ino: BigInt(book.id),
          format: 'epub',
          sizeBytes: 7,
          fileHash: hash,
        })
        .returning();
      const upload = async (count: number) => {
        const start = Date.parse(day(-1) + 'T12:00:00Z') / 1000;
        const events = Array.from({ length: count }, (_, page) => ({ page, totalPages: 25, startTime: start + page * 60, durationSeconds: 55 }));
        const response = await ctx.app.inject({
          method: 'POST',
          url: '/api/v1/koreader/plugin/page-stats',
          headers,
          payload: { deviceId: 'streak-device', deviceModel: 'E2E', pluginVersion: '0.4.0', books: [{ hash, bookFileId: file.id, events }] },
        });
        expect(response.statusCode, response.body).toBe(201);
        expect(response.json().unmatched).toEqual([]);
      };
      await upload(2);
      await check(5, 5, 2);
      await upload(3);
      await upload(3);
      await check(5, 5, 3);

      const other = await login(ctx, [Permission.ArticleImport, Permission.WallabagSync]);
      const empty = await read('koreader/plugin/catalog/dashboard', other.headers);
      expect(empty.readingStreak).toMatchObject({ currentStreak: 0, longestStreak: 0 });
      expect(empty.readingYear.minutes.every((value: number) => value === 0)).toBe(true);
    } finally {
      await harness.closeReaderStateIsolationE2EContext(ctx);
    }
  });

  it('isolates native editions and Wallabag articles and enforces device download permissions', async () => {
    const harness = await import('./e2e/reader-state-isolation/reader-state-isolation-harness.js');
    const ctx = await harness.createReaderStateIsolationE2EContext();
    try {
      const root = '/api/v1/koreader/plugin/catalog';
      const { user, headers } = await login(ctx, [Permission.WallabagSync]);
      const { libraryId, libraryFolderId, folderPath } = await harness.createLibraryWithFolder(ctx, { name: 'Articles ' + randomUUID() });
      await harness.grantLibraryAccess(ctx, user.userId, libraryId);
      await ctx.db
        .insert(schema.wallabagConnections)
        .values({ userId: user.userId, libraryId, url: 'https://example.org', remoteUser: 'reader', credentials: 'unused', lastSync: new Date() });
      const ids: number[] = [];
      const files: number[] = [];
      for (let i = 0; i < 4; i++) {
        const [book] = await ctx.db
          .insert(schema.books)
          .values({ libraryId, libraryFolderId, folderPath: folderPath + '/' + i })
          .returning();
        ids.push(book.id);
        const title = 'Article ' + i;
        await ctx.db.insert(schema.bookMetadata).values({ bookId: book.id, title, publisher: 'BookOrbit' });
        const absolutePath = folderPath + '/' + i + '.epub';
        await writeFile(absolutePath, 'Article');
        const [file] = await ctx.db
          .insert(schema.bookFiles)
          .values({ bookId: book.id, libraryFolderId, absolutePath, ino: BigInt(book.id), format: 'epub', sizeBytes: 7 })
          .returning();
        files.push(file.id);
        await ctx.db.update(schema.books).set({ primaryFileId: file.id }).where(eq(schema.books.id, book.id));
        const state = { archived: i === 0, favorite: i === 0, tags: ['tech'] };
        await ctx.db
          .insert(schema.wallabagEntries)
          .values({ ...state, bookId: book.id, userId: user.userId, remoteId: i + 1, title, digest: 'example', base: state, seen: new Date() });
      }
      const get = (url: string, auth = headers) => ctx.app.inject({ method: 'GET', url: root + url, headers: auth });
      const page = async (query: string) => {
        const res = await get('/articles?' + query);
        expect(res.statusCode, res.body).toBe(200);
        return res.json() as KoreaderArticlePage;
      };
      const first = await page('filter=unread&limit=2');
      expect(first.articles.map((a) => a.bookId)).toEqual([ids[3], ids[2]]);
      expect(first.canDownload).toBe(false);
      expect((await page('filter=unread&before=' + first.nextBefore)).articles.map((a) => a.bookId)).toEqual([ids[1]]);
      expect((await page('filter=all')).articles).toHaveLength(4);
      expect((await page('filter=favorites')).articles.map((a) => a.bookId)).toEqual([ids[0]]);
      expect((await get('/articles?limit=31')).statusCode).toBe(400);
      expect((await get('/articles?filter=bogus')).statusCode).toBe(400);
      const detail = await get('/articles/' + ids[0] + '?variant=original');
      expect(detail.statusCode, detail.body).toBe(200);
      expect(detail.json()).toMatchObject({ article: { tags: ['tech'], archived: true }, book: { id: ids[0] }, canDownload: false });
      expect((await get('/files/' + files[0] + '/download')).statusCode).toBe(403);
      const put = (payload: Record<string, unknown>, auth = headers) =>
        ctx.app.inject({ method: 'PUT', url: root + '/articles/' + ids[0] + '/state', headers: auth, payload });
      const edit = { field: 'archived', value: false, baseVersion: 0, editedAt: null };
      expect((await put({ ...edit, extra: true })).statusCode).toBe(400);
      expect((await put(edit)).json()).toMatchObject({ outcome: 'applied', version: 1, value: false });
      expect((await put(edit)).json()).toMatchObject({ outcome: 'unchanged', version: 1 });
      expect((await put({ ...edit, value: true })).json()).toMatchObject({ outcome: 'keptServer', version: 1, value: false });
      expect((await page('filter=archived')).articles).toHaveLength(0);
      expect((await page('filter=favorites')).articles).toHaveLength(1);
      const web = await ctx.app.inject({
        method: 'PATCH',
        url: '/api/v1/wallabag/articles/' + ids[0],
        headers: harness.authHeader(user.accessToken),
        payload: { favorite: false },
      });
      expect(web.statusCode, web.body).toBe(204);
      const oldFavorite = { field: 'favorite', value: true, baseVersion: 0, editedAt: '2025-01-01T00:00:00Z' };
      expect((await put(oldFavorite)).json()).toMatchObject({ outcome: 'keptServer', version: 1, value: false });
      expect((await put({ ...edit, value: true, baseVersion: 1 })).json()).toMatchObject({ outcome: 'applied', version: 2, value: true });
      expect((await page('filter=favorites')).articles).toHaveLength(0);
      const other = await login(ctx, [Permission.WallabagSync]);
      expect((await get('/articles/' + ids[0], other.headers)).statusCode).toBe(403);
      expect((await put(edit, other.headers)).statusCode).toBe(403);
      const denied = await login(ctx, []);
      expect((await get('/articles', denied.headers)).statusCode).toBe(403);
      await ctx.db.insert(schema.userPermissions).values({ userId: user.userId, permissionName: Permission.LibraryDownload });
      const download = await get('/files/' + files[0] + '/download');
      expect(download.statusCode, download.body).toBe(200);
      expect(download.body).toBe('Article');

      const native = await login(ctx, [Permission.ArticleImport, Permission.ApiKeys, Permission.ArticleSeriesCreate, Permission.LibraryDownload]);
      const interactive = harness.authHeader(native.user.accessToken);
      const setup = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/articles/connectors',
        headers: interactive,
        payload: { name: 'Test', createSeries: true, days: 1 },
      });
      expect(setup.statusCode, setup.body).toBe(201);
      const connector = { authorization: 'Bearer ' + setup.json().token };
      const payload = {
        deliveryId: 'first',
        source: 'Device test',
        title: 'Weekly',
        body: '# Original',
        format: 'markdown',
        seriesKey: 'tracker',
        seriesName: 'Tracker',
        issueDate: '2027-01-11',
      };
      const send = (value: typeof payload) => ctx.app.inject({ method: 'POST', url: '/api/v1/articles/import', headers: connector, payload: value });
      const firstReport = await send(payload);
      expect(firstReport.statusCode, firstReport.body).toBe(202);
      expect((await send(payload)).statusCode).toBe(200);
      expect((await send({ ...payload, body: 'Other' })).statusCode).toBe(409);
      expect((await ctx.app.inject({ method: 'GET', url: '/api/v1/articles/series', headers: connector })).statusCode).toBe(401);
      const { ReportWorker } = await import('../src/modules/articles/report-worker.js');
      const worker = ctx.app.get(ReportWorker);
      const readEdition = async (edition: number) => {
        await worker.process();
        const catalog = await get('/articles?filter=unread', native.headers);
        expect(catalog.statusCode, catalog.body).toBe(200);
        const rows = catalog.json().articles;
        expect(rows).toHaveLength(1);
        expect(rows[0].title).toContain('edition ' + edition);
        const detail = await get('/articles/' + rows[0].bookId, native.headers);
        expect(detail.statusCode, detail.body).toBe(200);
        return detail.json();
      };
      const original = await readEdition(1);
      expect((await send({ ...payload, deliveryId: 'corrected', body: '# Corrected' })).statusCode).toBe(202);
      const correction = await readEdition(2);
      expect(correction.article.fileId).not.toBe(original.article.fileId);
      expect(correction.book.files[0].devicePath).not.toBe(original.book.files[0].devicePath);
      expect((await get('/articles/' + original.article.bookId, native.headers)).statusCode).toBe(200);
      expect((await get('/articles/' + original.article.bookId, other.headers)).statusCode).toBe(403);
      const path = '/files/' + original.article.fileId + '/download';
      expect((await get(path, native.headers)).statusCode).toBe(200);
      expect([403, 404]).toContain((await get(path, other.headers)).statusCode);
      const late = await ctx.app.inject({
        method: 'PUT',
        url: root + '/articles/' + original.article.bookId + '/state',
        headers: native.headers,
        payload: { field: 'archived', value: true, baseVersion: 0, editedAt: null },
      });
      expect(late.json()).toMatchObject({ outcome: 'applied', value: true });
      expect((await get('/articles?filter=unread', native.headers)).json().articles[0].bookId).toBe(correction.article.bookId);
      expect(
        (await ctx.app.inject({ method: 'DELETE', url: '/api/v1/articles/connectors/' + setup.json().id, headers: interactive })).statusCode,
      ).toBe(204);
      expect((await send(payload)).statusCode).toBe(401);
    } finally {
      await harness.closeReaderStateIsolationE2EContext(ctx);
    }
  }, 120000);
});
