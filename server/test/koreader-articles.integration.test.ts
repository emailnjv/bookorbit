import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { Permission, type KoreaderArticlePage } from '@bookorbit/types';
import * as schema from '../src/db/schema';

describe.runIf(!!process.env.E2E_DATABASE_URL && process.env.E2E_DATABASE_URL === process.env.DATABASE_URL)('KOReader Articles HTTP catalog', () => {
  it('pages, reads and updates only visible Wallabag articles, enforcing download permission', async () => {
    const harness = await import('./e2e/reader-state-isolation/reader-state-isolation-harness');
    const ctx = await harness.createReaderStateIsolationE2EContext();
    try {
      const root = '/api/v1/koreader/plugin/catalog';
      async function login(permissions: Permission[]) {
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
      const { user, headers } = await login([Permission.WallabagSync]);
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
      const other = await login([Permission.WallabagSync]);
      expect((await get('/articles/' + ids[0], other.headers)).statusCode).toBe(403);
      expect((await put(edit, other.headers)).statusCode).toBe(403);
      const denied = await login([]);
      expect((await get('/articles', denied.headers)).statusCode).toBe(403);
      await ctx.db.insert(schema.userPermissions).values({ userId: user.userId, permissionName: Permission.LibraryDownload });
      const download = await get('/files/' + files[0] + '/download');
      expect(download.statusCode, download.body).toBe(200);
      expect(download.body).toBe('Article');
    } finally {
      await harness.closeReaderStateIsolationE2EContext(ctx);
    }
  }, 120000);
});
