import { ReportAccessRepository } from './report-access.repository';
import { ArticleTokenRepository } from './article-token.repository';
import { ReportLibraryRepository } from './report-library.repository';
import { ArticleImportRepository } from './article-import.repository';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import { Open } from 'unzipper';
import sharp from 'sharp';
import { eq, and, inArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Permission, EMPTY_CONTENT_FILTER_RULES, type ReportSubmission } from '@bookorbit/types';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { LibraryScopeRepository } from '../../common/library-scope/library-scope.repository';
import type { RequestUser } from '../../common/types/request-user';
import * as schema from '../../db/schema';
import { books, bookFiles, users, reportEditions, readingProgress, reportLibraries, libraries } from '../../db/schema';
import { UserEventsService } from '../user/user-events.service';
import { ReportWorker } from './report-worker';
import { ReportLibraryService } from './report-library.service';
import * as safeFetch from '../../common/utils/safe-fetch';
import { ReportRenderService } from './report-render.service';
import { ReportAccess } from './report-access.service';
import { ArticleImportService } from './article-import.service';
import { ArticleTokenService } from './article-token.service';
import { ReportMcpService } from './report-mcp.service';
import { ReportDto } from './dto/report.dto';
import { WallabagRepository } from '../wallabag/wallabag.repository';
import { articleEpub } from '../../common/articles/article-epub';
import { ArticleCatalogRepository } from '../wallabag/article-catalog.repository';

const example: ReportSubmission = {
  title: 'Weekly report',
  body: '## News\n\nToday',
  source: 'Claude Duet',
  seriesKey: 'tracker',
  seriesName: 'Tracker',
  issueDate: '2027-01-11',
  deliveryId: 'test-1',
  format: 'markdown',
};
const fixture = [
  '# News',
  '[Section](#news) [Citation](https://example.org/path) [^1]',
  '|a|b|',
  '|---|---|',
  '|1|2|',
  '',
  '```js',
  'const x = 5',
  '```',
  '',
  '```mermaid',
  'graph TD',
  ' A --> B',
  '```',
  '',
  '![missing](private.jpg)',
  '',
  ...Array.from({ length: 26 }, (_, j) => '$x^' + j + '$ '),
  '',
  '[^1]: see more',
  '',
  'FINAL-123',
].join('\n');
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const validate = (input: unknown) => pipe.transform(input, { type: 'body', metatype: ReportDto });
it('validates the report contract at the API boundary', async () => {
  expect(await validate(example)).toMatchObject(example);
  for (const invalid of [
    { userId: 4 },
    { issueDate: '2027-02-31' },
    { sourceUrl: 'javascript:alert(1)' },
    { seriesKey: '../no' },
    { format: 'react' },
    { body: ' ' },
    { issueId: null },
  ])
    await expect(validate({ ...example, ...invalid })).rejects.toThrow();
});
it('previews offline visuals, anchors, code, sources and missing asset warnings', async () => {
  const module = await Test.createTestingModule({ providers: [ReportRenderService] }).compile();
  const renderer = module.get(ReportRenderService);
  const view = await renderer.preview({ body: fixture, format: 'markdown' });
  expect(view.html.match(/data:image\/png/g)).toHaveLength(27);
  expect(view.html).toContain('href="#ref-');
  expect(view.html).toContain('Source links');
  expect(view.warnings).toHaveLength(1);
  const html = await renderer.preview({
    format: 'html',
    body: '<p onclick="x">Safe</p><script>alert(1)</script><math><mi>x</mi></math><svg width="40" height="40"><circle cx="20" cy="20" r="10"/></svg><a href="javascript:a">link</a>',
  });
  expect(html.html).not.toMatch(/script|onclick|javascript/);
  expect(html.html.match(/data:image\/png/g)).toHaveLength(2);
  await expect(renderer.preview({ sourceUrl: 'https://chatgpt.com/share/example' })).rejects.toThrow('transcript');
  await expect(renderer.preview({ sourceUrl: 'http://127.0.0.1/private' })).rejects.toThrow();
  await expect(renderer.preview({ body: '<script>test</script>', format: 'html' })).rejects.toThrow();
  await module.close();
}, 30000);
it('keeps Mermaid text legible against the node fill in the offline image', async () => {
  const body = ['```mermaid', 'graph TD', 'A[Original]', '```'].join('\n');
  const { html, warnings } = await new ReportRenderService().render({ body, format: 'markdown' });
  expect(warnings).toEqual([]);
  const encoded = /src="data:image\/png;base64,([^"]+)"/.exec(html)![1];
  const diagram = sharp(Buffer.from(encoded, 'base64'));
  const { width, height } = await diagram.metadata();
  const center = await diagram
    .extract({ left: Math.floor(width! / 2) - 28, top: Math.floor(height! / 2) - 14, width: 56, height: 28 })
    .greyscale()
    .raw()
    .toBuffer();
  expect(center.filter((v) => v < 100).length).toBeGreaterThan(30);
  expect(center.filter((v) => v > 220).length).toBeGreaterThan(300);
}, 30000);
it('extracts a public page, keeps local images offline and rejects sign-in forms', async () => {
  const renderer = new ReportRenderService();
  const fetch = vi.spyOn(safeFetch, 'safeFetchFollowingRedirects').mockImplementation((url, _init, options) => {
    options.checkHop?.(url);
    if (url.endsWith('figure.png'))
      return Promise.resolve(
        new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'), {
          headers: { 'Content-Type': 'image/png' },
        }),
      );
    const body = url.endsWith('login')
      ? '<form><input type=password></form>'
      : '<article><h1>Test report</h1><p>' + 'Full text of the article. '.repeat(15) + '</p><img alt="Chart" src="/figure.png"/></article>';
    return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'text/html' } }));
  });
  try {
    const view = await renderer.preview({ sourceUrl: 'https://example.org/report' });
    expect(view.body).toContain('data:image/png;base64,');
    expect(view.html).toContain('Full text');
    await expect(renderer.preview({ sourceUrl: 'https://example.org/login' })).rejects.toThrow();
  } finally {
    fetch.mockRestore();
  }
});
it('keeps edition identities distinct even for identical large artwork, and repeatable on rebuild', async () => {
  const meta = {
    technical: true,
    submittedAt: new Date('2027-01-01T00:00:00Z'),
    publisher: null,
    language: null,
    publishedDate: null,
    byline: [],
    images: new Map([[0, { mime: 'image/png', data: Buffer.alloc(30000) }]]),
  };
  const build = (id: string) => articleEpub(id, 'Report', '<img alt="chart"/><p>Body</p>', '', meta);
  const original = await build('one');
  expect(original.equals(await build('one'))).toBe(true);
  expect(original.subarray(0, 1024).equals((await build('two')).subarray(0, 1024))).toBe(false);
});
const connectionString = process.env.ARTICLE_TEST_DATABASE_URL;
it.skipIf(!connectionString)(
  'isolates editions, scoped credentials, device catalogs and repeated deliveries on PostgreSQL',
  async () => {
    const pool = new Pool({ connectionString }),
      db = drizzle(pool, { schema });
    const root = await mkdtemp(join(tmpdir(), 'bo-reports-'));
    const storage = { appDataPath: root, pauseReportImports: false } as never;
    const owners = await db
      .insert(users)
      .values([1, 2].map(() => ({ name: 'Test', username: randomUUID(), passwordHash: 'test' })))
      .returning();
    const actors = owners.map(
      (row) =>
        ({
          ...row,
          permissions: [Permission.ApiKeys, Permission.ArticleImport, Permission.ArticleSeriesCreate, Permission.LibraryDeleteBooks],
          contentFilters: EMPTY_CONTENT_FILTER_RULES,
        }) as unknown as RequestUser,
    );
    const [actor, other] = actors;
    const userService = { findByIdWithPermissions: (id: number) => Promise.resolve(actors.find((a) => a.id === id)) } as never;
    const scope = new LibraryScopeService(new LibraryScopeRepository(db)),
      access = new ReportAccess(new ReportAccessRepository(db), scope);
    const imports = new ArticleImportService(new ArticleImportRepository(db, storage, access), storage, access),
      library = new ReportLibraryService(new ReportLibraryRepository(db, access, scope)),
      tokens = new ArticleTokenService(new ArticleTokenRepository(db), userService);
    const worker = new ReportWorker(db, storage, new ReportRenderService(), userService, access, new UserEventsService());
    const device = new ArticleCatalogRepository(db, scope);
    const userIds = actors.map((a) => a.id);
    try {
      await db.insert(schema.userPermissions).values(actors.map((a) => ({ userId: a.id, permissionName: Permission.ArticleImport })));
      const original = { ...example, body: fixture };
      const pair = await Promise.all([imports.submit(actor, original), imports.submit(actor, original)]);
      expect(pair.map((r) => r.result).sort()).toEqual(['issue_created', 'unchanged']);
      const first = pair[0];
      expect(pair[1].importId).toBe(first.importId);
      await expect(imports.submit(actor, { ...original, body: 'changed' })).rejects.toThrow('delivery ID');
      const secondOwner = await imports.submit(other, original);
      expect(secondOwner.issueId).not.toBe(first.issueId);
      await expect(imports.status(other, first.importId)).rejects.toThrow();
      await expect(library.editions(other, first.issueId)).rejects.toThrow();
      expect(await scope.visibleIds(actor, true)).toEqual([]);
      expect(await scope.visibleIds({ ...other, isSuperuser: true })).not.toContain((await access.library(actor)).libraryId);
      await worker.process();
      const [one] = await library.editions(actor, first.issueId, true);
      expect(one.status).toBe('ready');
      const [file] = await db.select().from(bookFiles).where(eq(bookFiles.bookId, one.bookId));
      const zip = await Open.file(file.absolutePath);
      expect(zip.files.filter((f) => f.path.endsWith('.png'))).toHaveLength(27);
      const xhtml = (await zip.files.find((f) => f.path === 'article.xhtml')!.buffer()).toString();
      expect(xhtml).toContain('FINAL-123');
      expect(xhtml).toContain('href="#ref-');
      expect(xhtml).toContain('https://example.org/path');
      expect(xhtml).toContain('<table>');
      await db.insert(readingProgress).values({ userId: actor.id, bookFileId: file.id, percentage: 60 });
      await db
        .insert(schema.annotations)
        .values([1, 2, 3].map((id) => ({ userId: actor.id, bookId: one.bookId, text: 'Highlight ' + id, note: id === 1 ? 'My note' : null })));
      await db
        .insert(schema.bookmarks)
        .values({ userId: actor.id, bookId: one.bookId, bookFileId: file.id, title: 'My bookmark', cfi: 'epubcfi(/6/2!/4/2:0)' });
      const token = await tokens.create(actor, { name: 'Routine', seriesKey: 'tracker', createSeries: false, days: 1 });
      const sender = await tokens.authenticate(token.token);
      await expect(imports.submit(sender, { ...example, seriesKey: 'other' })).rejects.toThrow();
      await expect(imports.status(sender, first.importId)).rejects.toThrow();
      const mcp = new ReportMcpService(imports);
      const rpc = async (method: string, params: unknown) =>
        JSON.parse(
          (
            await mcp.handle(
              sender,
              { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
              { jsonrpc: '2.0', id: 1, method, params },
            )
          ).body,
        );
      expect(
        (await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result.serverInfo
          .name,
      ).toBe('bookorbit-articles');
      expect((await rpc('tools/list', {})).result.tools.map((t) => t.name)).toEqual(['import_article']);
      const corrected = { ...example, body: 'Corrected', deliveryId: 'correction' };
      const call = await rpc('tools/call', { name: 'import_article', arguments: corrected });
      expect(call.result.structuredContent).toMatchObject({ edition: 2, result: 'edition_added', issueId: first.issueId });
      expect((await imports.submit(sender, corrected)).result).toBe('unchanged');
      await tokens.revoke(actor.id, token.id);
      await expect(tokens.authenticate(token.token)).rejects.toThrow();
      expect((await library.editions(actor, first.issueId, true))[0].edition).toBe(1);
      await db
        .update(reportEditions)
        .set({ status: 'processing', nextRun: new Date(0), claimToken: randomUUID() })
        .where(and(eq(reportEditions.userId, actor.id), eq(reportEditions.edition, 2)));
      await worker.process();
      const [two, old] = await library.editions(actor, first.issueId);
      expect(two.current).toBe(true);
      expect(two.fileId).not.toBe(one.fileId);
      expect(two.progress).toBeNull();
      expect(old.progress).toBe(60);
      expect(await db.select().from(schema.annotations).where(eq(schema.annotations.bookId, two.bookId))).toHaveLength(0);
      expect(await db.select().from(schema.bookmarks).where(eq(schema.bookmarks.bookId, two.bookId))).toHaveLength(0);
      await library.state(actor, one.bookId, { field: 'archived', value: true });
      expect((await library.browse(actor, { filter: 'unread' })).items.map((x) => x.bookId)).toEqual([two.bookId]);
      expect(await db.select().from(schema.wallabagEntries).where(eq(schema.wallabagEntries.userId, actor.id))).toHaveLength(0);
      expect((await library.browse(actor, {})).items.map((a) => a.bookId)).toEqual([two.bookId]);
      expect((await device.native(actor, { filter: 'all', limit: 20 }))?.map((a) => a.bookId)).toEqual([two.bookId]);
      expect((await device.native(actor, { filter: 'all', limit: 1 }, one.bookId))?.length).toBe(1);
      expect((await imports.submit(actor, { ...original, deliveryId: 'other-retry' })).edition).toBe(1);
      expect((await library.editions(actor, first.issueId, true))[0].edition).toBe(2);
      await library.restore(actor, first.issueId, { edition: 1, expectedCurrent: 2 });
      await expect(library.restore(actor, first.issueId, { edition: 2, expectedCurrent: 2 })).rejects.toThrow();
      expect((await library.editions(actor, first.issueId, true))[0].progress).toBe(60);
      const notes = await db.select().from(schema.annotations).where(eq(schema.annotations.bookId, one.bookId));
      expect(notes).toHaveLength(3);
      expect(notes.map((n) => n.note)).toContain('My note');
      expect((await db.select().from(schema.bookmarks).where(eq(schema.bookmarks.bookId, one.bookId)))[0].bookFileId).toBe(file.id);
      const next = await imports.submit(actor, { ...original, deliveryId: 'next', issueDate: '2027-01-18' });
      expect(next.issueId).not.toBe(first.issueId);
      const standalone = await imports.submit(actor, {
        ...example,
        seriesKey: undefined,
        seriesName: undefined,
        issueDate: undefined,
        deliveryId: 'one-off',
      });
      expect(
        (
          await imports.submit(actor, {
            title: 'One-off correction',
            source: 'Manual',
            body: 'Edited',
            deliveryId: 'correction-2',
            format: 'markdown',
            issueId: standalone.issueId,
          })
        ).edition,
      ).toBe(2);
      const staged = await library.stage(actor, { sourceUrl: 'https://chatgpt.com/share/example' });
      const draft = staged.url.split('=')[1];
      await expect(library.draft(other, draft)).rejects.toThrow();
      expect((await library.draft(actor, draft)).sourceUrl).toContain('/share/example');
      await expect(library.draft(actor, draft)).rejects.toThrow();
      const wallabag = new WallabagRepository(db, scope);
      await wallabag.connect(actor.id, join(root, 'wallabag'), { credentials: 'test', url: 'https://example.org', remoteUser: 'test' });
      const [conn] = await db.select().from(schema.wallabagConnections).where(eq(schema.wallabagConnections.userId, actor.id));
      await wallabag.store(
        conn,
        undefined,
        { remoteId: 1, title: 'Saved page', digest: 'synced', source: null, savedHtml: null, leadImage: null },
        { archived: false, favorite: false, tags: [] },
        new Date(),
        await wallabag.folder(conn),
      );
      await db.insert(schema.userPermissions).values({ userId: actor.id, permissionName: Permission.WallabagSync });
      const mixed = { ...actor, permissions: [...actor.permissions, Permission.WallabagSync] };
      expect((await library.browse(mixed, {})).items).toHaveLength(4);
      expect((await library.browse(mixed, { seriesKey: original.seriesKey })).items.map((row) => row.issueId)).toEqual([next.issueId, first.issueId]);
      expect((await library.browse(actor, {})).items).toHaveLength(3);
      expect((await library.browse(mixed, { origin: 'wallabag' })).items[0].issueId).toBeNull();
      const pending = await imports.submit(actor, { ...original, body: 'Late update', deliveryId: 'pending' });
      await library.restore(actor, first.issueId, { edition: 2, expectedCurrent: 1 });
      await worker.process();
      expect((await imports.status(actor, pending.importId)).status).toBe('ready');
      expect((await library.editions(actor, first.issueId, true))[0].edition).toBe(2);
      await expect(library.remove(actor, first.issueId, 2)).rejects.toThrow();
      await library.remove(actor, first.issueId, 3);
      expect((await library.browse(mixed, { origin: 'wallabag' })).items).toHaveLength(1);
      await db.delete(libraries).where(eq(libraries.id, conn.libraryId));
      await worker.cleanup();
      expect(await db.select().from(books).where(eq(books.id, one.bookId))).toHaveLength(0);
      expect((await library.browse(other, {})).items).toHaveLength(1);
    } finally {
      const managed = await db.select().from(reportLibraries).where(inArray(reportLibraries.userId, userIds));
      if (managed.length)
        await db.delete(libraries).where(
          inArray(
            libraries.id,
            managed.map((row) => row.libraryId),
          ),
        );
      await db.delete(users).where(inArray(users.id, userIds));
      await pool.end();
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);
