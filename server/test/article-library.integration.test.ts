import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { and, eq, inArray } from 'drizzle-orm';
import { Permission } from '@bookorbit/types';
import { Open } from 'unzipper';
import * as schema from '../src/db/schema';

describe.runIf(!!process.env.E2E_DATABASE_URL && process.env.E2E_DATABASE_URL === process.env.DATABASE_URL)('Web article library', () => {
  it('rechecks legacy unknown bylines once and permits review of eleven names in printed order', async () => {
    const harness = await import('./e2e/reader-state-isolation/reader-state-isolation-harness');
    const { DetectionRepository } = await import('../src/modules/wallabag/detection/detection.repository');
    const ctx = await harness.createReaderStateIsolationE2EContext({ realMetadata: true });
    try {
      const { app, db } = ctx;
      const user = await harness.createUserAndLogin(ctx, { permissions: [Permission.WallabagSync] });
      const { userId } = user;
      const { libraryId, libraryFolderId, folderPath } = await harness.createLibraryWithFolder(ctx, { name: 'Bylines ' + randomUUID() });
      await harness.grantLibraryAccess(ctx, userId, libraryId);
      await db
        .insert(schema.wallabagConnections)
        .values({ userId, libraryId, url: 'https://example.org', remoteUser: 'reader', credentials: 'unused', paused: true });
      const names = Array.from({ length: 11 }, (_, i) => 'Writer ' + (i + 1));
      const credit = names.map((name, i) => name + ' (@writer' + i + ')').join(', ');
      const html = '<table><tr><th>Authors</th><td>' + credit + '</td></tr></table>';
      const state = { archived: false, favorite: false, tags: [] };
      const books = await db
        .insert(schema.books)
        .values([1, 2, 3].map((i) => ({ libraryId, libraryFolderId, folderPath: folderPath + '/' + i })))
        .returning({ id: schema.books.id });
      const bookId = books[0].id;
      await db.insert(schema.bookMetadata).values(books.map((b) => ({ bookId: b.id, title: 'Story' })));
      await db.insert(schema.wallabagEntries).values(
        books.map((b, i) => ({
          userId,
          bookId: b.id,
          remoteId: i + 1,
          title: 'Story',
          ...state,
          base: state,
          digest: 'd',
          seen: new Date(),
          job: 'ready' as const,
          savedHtml: i === 1 ? '<p>Just an opening paragraph.</p>' : html,
        })),
      );
      await db.insert(schema.articleDetections).values(
        books.map((b, i) => ({
          userId,
          bookId: b.id,
          key: 'old' + i,
          digest: 'd',
          state: i === 2 ? ('rejected' as const) : ('unknown' as const),
          evidence: { source: 'saved' as const, excerpts: [], paragraph: '' },
        })),
      );
      const call = (path: string, payload?: object) =>
        app.inject({
          url: '/api/v1/wallabag/detection' + path,
          method: payload ? 'POST' : 'GET',
          headers: harness.authHeader(user.accessToken),
          payload,
        });
      const batch = await call('/missing', {});
      expect(batch.statusCode, batch.body).toBe(202);
      expect(batch.json()).toMatchObject({ count: 2, failed: 0 });
      const repo = app.get(DetectionRepository);
      const row = await repo.record(userId, bookId);
      expect(row).toMatchObject({ state: 'queued', evidence: { excerpts: ['Authors: ' + credit] } });
      expect((await repo.record(userId, books[1].id)).state).toBe('unknown');
      expect((await repo.record(userId, books[2].id)).state).toBe('rejected');
      await repo.finish(await repo.owner(userId), bookId, row.key, names, row.evidence.excerpts[0]);
      expect((await call('/missing', {})).json()).toMatchObject({ count: 0 });
      expect((await call('?bookId=' + bookId)).json().items[0]).toMatchObject({ state: 'review', names });
      const review = (authors: string[]) => call('/' + bookId + '/review', { key: row.key, action: 'approve', names: authors });
      expect((await review(Array(31).fill('Too many'))).statusCode).toBe(400);
      const approved = await review(names);
      expect(approved.statusCode, approved.body).toBe(204);
      const links = await db
        .select({ name: schema.authors.name })
        .from(schema.bookAuthors)
        .innerJoin(schema.authors, eq(schema.bookAuthors.authorId, schema.authors.id))
        .where(eq(schema.bookAuthors.bookId, bookId))
        .orderBy(schema.bookAuthors.displayOrder);
      expect(links.map((a) => a.name)).toEqual(names);
    } finally {
      await harness.closeReaderStateIsolationE2EContext(ctx);
    }
  }, 120000);

  it('counts, pages, freezes and revalidates article selections and streams permitted files', async () => {
    const harness = await import('./e2e/reader-state-isolation/reader-state-isolation-harness');
    const ctx = await harness.createReaderStateIsolationE2EContext();
    try {
      const { db, app } = ctx;
      const user = await harness.createUserAndLogin(ctx, { permissions: [Permission.WallabagSync, Permission.LibraryDownload] });
      const other = await harness.createUserAndLogin(ctx, { permissions: [Permission.WallabagSync] });
      const { userId } = user;
      const { libraryId, libraryFolderId, folderPath } = await harness.createLibraryWithFolder(ctx, { name: 'Articles ' + randomUUID() });
      await harness.grantLibraryAccess(ctx, userId, libraryId);
      await db
        .insert(schema.wallabagConnections)
        .values({ userId, libraryId, url: 'https://example.org', remoteUser: 'reader', credentials: 'unused', lastSync: new Date(), paused: true });
      const books = await db
        .insert(schema.books)
        .values(Array.from({ length: 252 }, (_, i) => ({ libraryId, libraryFolderId, folderPath: folderPath + '/' + i })))
        .returning({ id: schema.books.id });
      const ids = books.map((b) => b.id);
      const e = schema.wallabagEntries;
      const state = { archived: false, favorite: true, tags: ['science', 'space'] };
      await db
        .insert(schema.bookMetadata)
        .values(ids.map((bookId, i) => ({ bookId, title: (i < 100 ? 'Alpha' : 'Zoo') + ' essay ' + i, publisher: 'Paper' })));
      await db.insert(e).values(
        ids.map((bookId, i) => ({
          userId,
          bookId,
          remoteId: i + 1,
          title: 'Story',
          ...state,
          archived: i === 251,
          base: state,
          digest: 'test',
          seen: new Date(),
          job: 'ready' as const,
        })),
      );
      const files = await db
        .insert(schema.bookFiles)
        .values(
          ids.map((bookId, i) => ({
            bookId,
            libraryFolderId,
            absolutePath: folderPath + '/' + i + '.epub',
            ino: BigInt(bookId),
            sizeBytes: 5,
            format: 'epub',
          })),
        )
        .returning();
      for (const file of files) await writeFile(file.absolutePath, 'Story');
      await db
        .update(schema.books)
        .set({ primaryFileId: schema.bookFiles.id })
        .from(schema.bookFiles)
        .where(and(eq(schema.books.libraryId, libraryId), eq(schema.books.id, schema.bookFiles.bookId)));
      const call = (path: string, payload?: object, session = user) =>
        app.inject({ url: '/api/v1/wallabag/' + path, method: payload ? 'POST' : 'GET', headers: harness.authHeader(session.accessToken), payload });
      const filters = { state: 'unread', favoritesOnly: true, tag: 'science' };
      const page = await call('browse', { ...filters, sort: 'title', direction: 'asc' });
      expect(page.statusCode, page.body).toBe(200);
      expect(page.json()).toMatchObject({ counts: { all: 252, unread: 251, inProgress: 0, archived: 1 }, letters: { A: 100, Z: 151 }, total: 251 });
      for (const session of [user, other]) {
        const counts = await app.inject({ url: '/api/v1/browse-counts', method: 'GET', headers: harness.authHeader(session.accessToken) });
        expect(counts.statusCode, counts.body).toBe(200);
        expect(counts.json().articles).toBe(session === user ? page.json().counts.all : 0);
      }
      expect(page.json().articles).toHaveLength(30);
      expect((await call('browse', { q: 'Paper', offset: 250 })).json().articles).toHaveLength(2);
      expect((await call('browse', { unrecognized: true })).statusCode).toBe(400);
      expect((await call('selections', { filters: [] })).statusCode).toBe(400);
      expect((await call('selections', { filters: { unknown: true } })).statusCode).toBe(400);
      const secondPage = await call('browse', { ...filters, sort: 'title', direction: 'asc', offset: 30 });
      const pageIds = [page, secondPage].flatMap((p) => p.json().articles.map((a: { bookId: number }) => a.bookId));
      expect(new Set(pageIds).size).toBe(60);
      const reverse = await call('browse', { ...filters, sort: 'title', direction: 'desc', offset: 221 });
      expect(reverse.json().articles.map((a: { bookId: number }) => a.bookId)).toEqual(pageIds.slice(0, 30).reverse());
      expect((await call('browse', { minMinutes: 8, maxMinutes: 1 })).statusCode).toBe(400);
      expect((await call('articles/' + ids[0], undefined, other)).statusCode).toBe(403);
      const selection = await call('selections', { filters });
      expect(selection.statusCode, selection.body).toBe(201);
      const scope = 'selections/' + selection.json().id;
      expect(selection.json().total).toBe(251);
      expect((await call(scope + '/preview')).statusCode).toBe(400);
      expect((await call(scope + '/preview', undefined, other)).statusCode).toBe(403);
      await db.insert(schema.readingProgress).values({ bookFileId: files[0].id, userId, percentage: 40 });
      await db.update(e).set({ archived: false }).where(eq(e.bookId, ids[251]));
      const changed = await call('browse', { ...filters, selectionId: selection.json().id, sort: 'added', direction: 'desc' });
      expect(changed.json().counts).toMatchObject({ unread: 251, inProgress: 1 });
      expect(changed.json().articles.find((a: { bookId: number }) => a.bookId === ids[251]).selected).toBe(false);
      expect((await call(scope + '/preview')).json()).toMatchObject({ eligible: 250, skipped: 1 });
      const zip = await call(scope + '/zip');
      expect(zip.statusCode).toBe(200);
      const names = (await Open.buffer(zip.rawPayload)).files.map((file) => file.path);
      expect(names).toHaveLength(250);
      expect(names).not.toContain('article-' + ids[0] + '.epub');
      expect(names).not.toContain('article-' + ids[251] + '.epub');
      for (const processed of [100, 200, 251, 251]) {
        const batch = await call(scope + '/apply', { action: 'archive' });
        expect(batch.statusCode, batch.body).toBe(200);
        expect(batch.json()).toMatchObject({ processed, succeeded: processed - 1, skipped: 1, done: processed === 251 });
      }
      const rows = await db
        .select({ id: e.bookId })
        .from(e)
        .where(and(eq(e.userId, userId), eq(e.archived, false)));
      expect(rows.map((r) => r.id).sort((a, b) => a - b)).toEqual([ids[0], ids[251]]);
      for (const action of ['addTags', 'removeTags']) {
        const sel = await call('selections', { filters: {}, ids: ids.slice(1, 3) });
        const response = await call('selections/' + sel.json().id + '/apply', { action, tags: [action === 'addTags' ? 'new' : 'space'] });
        expect(response.json().succeeded).toBe(2);
      }
      const tags = await db
        .select({ tags: e.tags })
        .from(e)
        .where(inArray(e.bookId, ids.slice(1, 3)));
      expect(tags.every((row) => row.tags.join(',') === 'new,science')).toBe(true);
      const single = async (change: object) => {
        const snapshot = await call('selections', { filters: {}, ids: [ids[0]] });
        return call('selections/' + snapshot.json().id + '/apply', change);
      };
      const details = async () => (await call('articles/' + ids[0])).json();
      for (const [action, readingState] of [
        ['archive', 'archived'],
        ['unarchive', 'inProgress'],
      ]) {
        expect((await single({ action })).json().succeeded).toBe(1);
        expect(await details()).toMatchObject({ readingState, progress: 40 });
      }
      for (const action of ['unfavorite', 'favorite']) {
        expect((await single({ action })).json().succeeded).toBe(1);
        expect(await details()).toMatchObject({ favorite: action === 'favorite', progress: 40 });
      }
      const [changedEntry] = await db
        .select({ revision: e.revision, archived: e.archivedVersion, favorite: e.favoriteVersion, dirty: e.dirty })
        .from(e)
        .where(eq(e.bookId, ids[0]));
      expect(changedEntry).toMatchObject({ archived: 2, favorite: 2, dirty: true });
      const [kept, added, denied] = await db
        .insert(schema.collections)
        .values([
          { userId, name: 'Preserved' },
          { userId, name: 'Added' },
          { userId: other.userId, name: 'Private' },
        ])
        .returning({ id: schema.collections.id, name: schema.collections.name });
      expect((await single({ action: 'addCollections', collectionIds: [denied.id] })).statusCode).toBe(403);
      expect((await single({ action: 'addCollections', collectionIds: [kept.id, added.id] })).json().succeeded).toBe(1);
      expect((await details()).collections).toEqual([kept, added]);
      expect((await call('browse', { collectionId: added.id })).json().total).toBe(1);
      expect((await single({ action: 'removeCollections', collectionIds: [added.id] })).json().succeeded).toBe(1);
      expect((await details()).collections).toEqual([kept]);
      const missing = await call('selections', { filters: { state: 'inProgress' }, ids: [ids[0], ids[1]] });
      const selected = 'selections/' + missing.json().id;
      expect((await call(selected + '/preview')).json()).toMatchObject({ eligible: 1, skipped: 1 });
      await db
        .update(schema.articleSelections)
        .set({ expires: new Date(0) })
        .where(eq(schema.articleSelections.id, missing.json().id));
      expect((await call(selected + '/apply', { action: 'favorite' })).statusCode).toBe(404);
      expect((await call('browse', { selectionId: missing.json().id })).statusCode).toBe(404);
      for (const percentage of [65, 100]) {
        const saved = await app.inject({
          url: '/api/v1/reading-progress',
          method: 'PUT',
          headers: harness.authHeader(user.accessToken),
          payload: { writes: [{ fileId: files[0].id, percentage, kind: 'text' }] },
        });
        expect(saved.statusCode, saved.body).toBe(200);
        expect(await details()).toMatchObject({ readingState: percentage === 100 ? 'archived' : 'inProgress', progress: percentage });
      }
      expect((await single({ action: 'unarchive' })).json().succeeded).toBe(1);
      expect(await details()).toMatchObject({ readingState: 'unread', progress: 100, archived: false });
      const exportAll = await call('selections', { filters: {}, ids: ids.slice(0, 251) });
      const exportPath = 'selections/' + exportAll.json().id;
      await db
        .update(schema.bookFiles)
        .set({ absolutePath: folderPath + '/absent.epub' })
        .where(eq(schema.bookFiles.id, files[0].id));
      expect((await call(exportPath + '/preview')).json()).toMatchObject({ eligible: 250, skipped: 1 });
      await db
        .update(schema.books)
        .set({ primaryFileId: null })
        .where(inArray(schema.books.id, ids.slice(0, 2)));
      expect((await call(exportPath + '/preview')).json()).toMatchObject({ eligible: 249, skipped: 2 });
      const none = await call('selections', { filters: {}, ids: ids.slice(0, 2) });
      const nonePath = 'selections/' + none.json().id;
      expect((await call(nonePath + '/preview')).json()).toMatchObject({ eligible: 0, skipped: 2 });
      expect((await call(nonePath + '/zip')).statusCode).toBe(400);
      const permissions = schema.userPermissions;
      await db.delete(permissions).where(and(eq(permissions.userId, userId), eq(permissions.permissionName, Permission.LibraryDownload)));
      expect((await call(exportPath + '/zip')).statusCode).toBe(403);
      await db.insert(permissions).values([
        { userId, permissionName: Permission.LibraryDownload },
        { userId, permissionName: Permission.DemoRestricted },
      ]);
      expect((await call(exportPath + '/preview')).statusCode).toBe(403);
      expect((await call(exportPath + '/apply', { action: 'archive' })).statusCode).toBe(403);
    } finally {
      await harness.closeReaderStateIsolationE2EContext(ctx);
    }
  }, 120000);
});
