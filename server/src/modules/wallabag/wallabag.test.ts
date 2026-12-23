import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { Open } from 'unzipper';
import { XMLValidator } from 'fast-xml-parser';
import { articleEpub, embeddedImages } from './article-epub';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WallabagClientService, mergeState } from './wallabag-client.service';
import { appConfig } from '../../config/config';
import { safeFetch } from '../../common/utils/safe-fetch';
import { ListArticlesDto, UpdateArticleDto } from './dto';

vi.mock('../../common/utils/safe-fetch', () => ({ safeFetch: vi.fn() }));
const fetchMock = vi.mocked(safeFetch);
beforeEach(() => fetchMock.mockReset());

it('generates a standalone EPUB, stripping active markup and embedding available images', async () => {
  fetchMock.mockResolvedValue(new Response('test', { headers: { 'content-type': 'image/png' } }));
  const file = await articleEpub(
    'wallabag:1:2',
    'A & B',
    '<div><p onclick="bad()">Text &amp; more</p><script>bad()</script><a href="javascript:bad()">Link</a><a href="/other">safe</a><img src="one.png"/></div>',
    'https://example.org/article',
  );
  const { files } = await Open.buffer(file);
  expect(files[0].path).toBe('mimetype');
  expect(files[0].compressionMethod).toBe(0);
  expect(files.map((f) => f.path)).toContain('img0.png');
  for (const f of files.filter((f) => /xml$|opf$|xhtml$/.test(f.path))) {
    const xml = (await f.buffer()).toString();
    expect(XMLValidator.validate(xml)).toBe(true);
    if (f.path === 'article.xhtml') {
      expect(xml).not.toMatch(/bad|script|onclick/);
      expect(xml).toContain('https://example.org/other');
      expect(xml).toContain('A &amp; B');
      expect(xml).toContain('img0.png');
    }
  }
});
it('keeps saved images and chapter positions during offline metadata and cover upgrades', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'article-assets-'));
  try {
    const path = join(dir, 'active.epub');
    const source = '<p>By Jane</p><img src="gone.png" alt="caption"><img src="credit.png" alt="byline">';
    const url = 'https://example.org/page';
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('credit', { headers: { 'content-type': 'image/png' } }));
    const before = await articleEpub('wallabag:1:2', 'A & B', source, url);
    await writeFile(path, before);
    fetchMock.mockReset();
    const after = await articleEpub('wallabag:1:2', 'A & B', source, url, {
      images: await embeddedImages(path),
      byline: ['Jane & Jo'],
      publisher: 'Example Press',
      publishedDate: '2025-01-02',
      language: 'en',
      cover: Buffer.from('cover'),
    });
    expect(fetchMock).not.toHaveBeenCalled();
    const read = async (bytes: Buffer, name: string) => (await (await Open.buffer(bytes)).files.find((f) => f.path === name)!.buffer()).toString();
    expect(await read(after, 'article.xhtml')).toEqual(await read(before, 'article.xhtml'));
    expect(await read(after, 'img1.png')).toEqual('credit');
    const opf = await read(after, 'book.opf');
    expect(XMLValidator.validate(opf)).toBe(true);
    expect(opf).toContain('<dc:creator>Jane &amp; Jo</dc:creator>');
    expect(opf).toContain('<dc:publisher>Example Press</dc:publisher>');
    expect(opf).toContain('properties="cover-image"');
    expect(opf).toContain('<spine><itemref idref="article"/></spine>');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('merges independent edits and preserves tag removals', () => {
  const base = { archived: false, favorite: false, tags: ['old', 'remove'] };
  expect(mergeState(base, { ...base, favorite: true, tags: ['local', 'old'] }, { ...base, archived: true, tags: ['remove', 'remote'] })).toEqual({
    archived: true,
    favorite: true,
    tags: ['local', 'remote'],
  });
});
it('rejects unknown fields and converts pagination query strings', async () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
  await expect(pipe.transform({ userId: 3, archived: true }, { type: 'body', metatype: UpdateArticleDto })).rejects.toThrow();
  await expect(pipe.transform({ before: '3' }, { type: 'query', metatype: ListArticlesDto })).resolves.toMatchObject({ before: 3 });
});
it('keeps credentials encrypted, refreshes expired tokens and only writes changed fields', async () => {
  const module = await Test.createTestingModule({
    providers: [WallabagClientService, { provide: appConfig.KEY, useValue: { wallabagKey: 'ab'.repeat(32) } }],
  }).compile();
  const client = module.get(WallabagClientService);
  fetchMock
    .mockResolvedValueOnce(Response.json({ access_token: 'initial-token', refresh_token: 'refresh-token', expires_in: 0 }))
    .mockResolvedValueOnce(Response.json({ id: 5 }))
    .mockResolvedValueOnce(Response.json({ access_token: 'next-token', refresh_token: 'next-refresh', expires_in: 3600 }))
    .mockResolvedValueOnce(Response.json({}));
  const account = await client.connect({
    url: 'https://example.org/',
    username: 'user',
    password: 'secret-password',
    clientId: 'client',
    clientSecret: 'client-secret',
  });
  expect(JSON.stringify(account)).not.toMatch(/secret-password|client-secret|refresh-token|initial-token/);
  const save = vi.fn();
  const api = client.open(account.url, account.credentials, save);
  await api.update(
    { id: 2, title: 'Example', content: '', url: 'https://example.org', is_archived: 0, is_starred: 0, tags: [] },
    { archived: true, favorite: false, tags: [] },
  );
  expect(save).toHaveBeenCalledOnce();
  const [url, request] = fetchMock.mock.calls[3];
  expect(url).toBe('https://example.org/api/entries/2.json');
  expect(request?.method).toBe('PATCH');
  expect(request?.body).toEqual(new URLSearchParams({ archive: '1' }));
});
