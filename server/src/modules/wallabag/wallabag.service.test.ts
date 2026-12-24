import { computeFileHash } from '../../common/utils/file-hash.utils';
import { createHash } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { BadGatewayException } from '@nestjs/common';
import { WallabagClientService } from './wallabag-client.service';
import { WallabagService } from './wallabag.service';
import { WallabagRepository } from './wallabag.repository';
import { storageConfig } from '../../config/config';
import { BookChangesService } from '../../common/book-changes/book-changes.service';

async function fixture() {
  const api = { page: vi.fn(), get: vi.fn() };
  const changes = { notify: vi.fn() };
  const account = { metadataVersion: 1, userId: 1, lastSync: null, lastFull: null, credentials: 'encrypted', url: 'https://example.org' };
  const repository = {
    claim: vi.fn().mockResolvedValue(account),
    progress: vi.fn(),
    folder: vi.fn().mockResolvedValue({ path: '/unused' }),
    missingHashes: vi.fn().mockResolvedValue([]),
    saveHashes: vi.fn(),
    captureFinished: vi.fn(),
    batch: vi.fn().mockResolvedValue([]),
    pending: vi.fn().mockResolvedValue([]),
    markSeen: vi.fn(),
    saveSource: vi.fn(),
    store: vi.fn(),
    remove: vi.fn(),
  };
  const mod = await Test.createTestingModule({
    providers: [
      WallabagService,
      { provide: BookChangesService, useValue: changes },
      { provide: WallabagRepository, useValue: repository },
      { provide: WallabagClientService, useValue: { open: () => api } },
      { provide: storageConfig.KEY, useValue: {} },
    ],
  }).compile();
  return { service: mod.get(WallabagService), api, repository, account, changes };
}
it('refreshes only the owner’s browse counts once after new articles arrive, including on a partial sync', async () => {
  const { service, api, changes } = await fixture();
  const entry = { title: 'One', url: 'https://example.org', content: 'text', tags: [], is_archived: false, is_starred: false };
  api.page.mockResolvedValueOnce({
    total: 3,
    pages: 1,
    _embedded: {
      items: [
        { ...entry, id: 1 },
        { ...entry, id: 2 },
        { ...entry, id: 3, tags: null },
      ],
    },
  });
  await service.start(1, true);
  expect(changes.notify).toHaveBeenCalledExactlyOnceWith({ userId: 1 });
});
it('does not reconcile missing articles or advance the sync cursor on a partial archive', async () => {
  const { service, api, repository } = await fixture();
  api.page.mockResolvedValue({ total: 50, pages: 5, _embedded: { items: [] } });
  await service.start(1, true);
  expect(repository.pending).not.toHaveBeenCalled();
  expect(repository.remove).not.toHaveBeenCalled();
  expect(repository.progress).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 1 }), { error: expect.any(String) }, true);
});
it('retains local articles when the individual deletion check fails', async () => {
  const { service, api, repository } = await fixture();
  api.page.mockResolvedValue({ total: 0, pages: 0, _embedded: { items: [] } });
  repository.pending.mockResolvedValueOnce([]).mockResolvedValueOnce([{ remoteId: 9, bookId: 4 }]);
  api.get.mockRejectedValue(new BadGatewayException());
  await service.start(1, true);
  expect(api.get).toHaveBeenCalledWith(9);
  expect(repository.remove).not.toHaveBeenCalled();
  expect(repository.progress).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 1 }), { error: expect.any(String) }, true);
});
it('resumes the full archive with the original start time and cursor', async () => {
  const { service, api, repository, account } = await fixture();
  const start = new Date('2025-01-01T00:00:00Z');
  repository.claim.mockResolvedValue({ ...account, checkpoint: { start: start.toISOString(), page: 2, processed: 10, total: 11 } });
  const entry = { id: 1, title: 'One', url: 'https://example.org', content: 'text', tags: [], is_archived: false, is_starred: false };
  const digest = createHash('sha256')
    .update(JSON.stringify([entry.title, entry.url, entry.content]))
    .digest('hex');
  repository.batch.mockResolvedValue([{ bookId: 7, remoteId: 1, digest, archived: false, favorite: false, tags: [], dirty: false }]);
  api.page.mockResolvedValue({ total: 11, pages: 2, _embedded: { items: [entry] } });
  await service.start(1, true);
  expect(api.page).toHaveBeenCalledWith(2, 0);
  expect(repository.markSeen).toHaveBeenCalledWith(1, [7], start);
  expect(repository.progress).toHaveBeenLastCalledWith(
    expect.objectContaining({ userId: 1 }),
    expect.objectContaining({ lastSync: start, checkpoint: null, processed: 11 }),
    true,
  );
  expect(repository.remove).not.toHaveBeenCalled();
});

it('indexes existing articles for KOReader even when Wallabag returns no changes', async () => {
  const { service, api, repository, account, changes } = await fixture();
  const path = __filename;
  repository.missingHashes.mockResolvedValueOnce([{ id: 7, bookId: 8, path }]);
  api.page.mockResolvedValue({ total: 0, pages: 0, _embedded: { items: [] } });
  await service.start(1, true);
  expect(repository.saveHashes).toHaveBeenCalledWith(account, [{ id: 7, hash: await computeFileHash(path) }]);
  expect(changes.notify).not.toHaveBeenCalled();
});

it('queues changed bylines independently of the normal incremental cursor', async () => {
  const { service, api, repository, account } = await fixture();
  const now = new Date();
  repository.claim.mockResolvedValue({ ...account, metadataVersion: 0, lastSync: now, lastFull: now, checkpoint: null });
  const entry = {
    id: 3,
    title: 'Old',
    url: 'https://example.org/post',
    content: 'body',
    published_by: [' A ', 'B'],
    published_at: '2021-01-02',
    tags: [],
    is_archived: true,
    is_starred: false,
  };
  const digest = createHash('sha256')
    .update(JSON.stringify([entry.title, entry.url, entry.content]))
    .digest('hex');
  const row = { remoteId: 3, bookId: 12, digest, archived: true, favorite: false, tags: [] };
  repository.batch.mockResolvedValue([row]);
  api.page.mockResolvedValue({ total: 1, pages: 1, _embedded: { items: [entry] } });
  await service.start(1, true);
  expect(api.page).toHaveBeenCalledWith(1, Math.floor(now.getTime() / 1000) - 60);
  expect(repository.pending).not.toHaveBeenCalledWith(1, 0, expect.any(Date));
  const source = { url: entry.url, authors: ['A', 'B'], site: 'example.org', publishedAt: entry.published_at, language: null };
  expect(repository.saveSource).toHaveBeenCalledWith(1, 12, source, entry.content, null);
  expect(repository.progress).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 1 }), expect.objectContaining({ metadataVersion: 1 }), true);
  repository.batch.mockResolvedValue([{ ...row, source }]);
  await service.start(1, true);
  expect(repository.saveSource).toHaveBeenCalledTimes(1);
  entry.published_by = ['C'];
  await service.start(1, true);
  expect(repository.saveSource).toHaveBeenLastCalledWith(1, 12, { ...source, authors: ['C'] }, entry.content, null);
});

it('keeps the backfill pending when metadata persistence fails', async () => {
  const { service, api, repository, account } = await fixture();
  repository.claim.mockResolvedValue({ ...account, metadataVersion: 0 });
  const entry = { id: 3, title: 'Old', url: 'https://example.org/article', content: 'Old', tags: [], is_archived: true, is_starred: false };
  const digest = createHash('sha256')
    .update(JSON.stringify([entry.title, entry.url, entry.content]))
    .digest('hex');
  repository.batch.mockResolvedValue([{ remoteId: 3, bookId: 12, digest, archived: true, favorite: false, tags: [] }]);
  repository.saveSource.mockRejectedValueOnce(new Error('DB busy'));
  api.page.mockResolvedValue({ total: 1, pages: 1, _embedded: { items: [entry] } });
  await service.start(1, true);
  expect(repository.progress.mock.calls.at(-1)?.[1]).toMatchObject({ failed: 1 });
  expect(repository.progress.mock.calls.at(-1)?.[1]).not.toHaveProperty('metadataVersion');
  expect(repository.remove).not.toHaveBeenCalled();
  await service.start(1, true);
  expect(repository.saveSource).toHaveBeenLastCalledWith(
    1,
    12,
    expect.objectContaining({ authors: [], publishedAt: null, url: entry.url }),
    entry.content,
    null,
  );
  expect(repository.progress).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 1 }), expect.objectContaining({ metadataVersion: 1 }), true);
});

it('resumes a checkpoint created during the source backfill', async () => {
  const { service, api, repository, account } = await fixture();
  const start = new Date().toISOString();
  repository.claim.mockResolvedValue({ ...account, metadataVersion: 0, checkpoint: { metadataVersion: 1, start, page: 2, total: 2, processed: 1 } });
  const entry = { id: 4, title: 'Two', url: 'https://example.org/two', content: '2', tags: [], is_archived: false, is_starred: false };
  const digest = createHash('sha256')
    .update(JSON.stringify([entry.title, entry.url, entry.content]))
    .digest('hex');
  repository.batch.mockResolvedValue([{ remoteId: 4, bookId: 13, digest, archived: false, favorite: false, tags: [] }]);
  api.page.mockResolvedValue({ total: 2, pages: 2, _embedded: { items: [entry] } });
  await service.start(1, true);
  expect(api.page).toHaveBeenCalledWith(2, 0);
  expect(repository.progress).toHaveBeenLastCalledWith(
    expect.objectContaining({ userId: 1 }),
    expect.objectContaining({ metadataVersion: 1, processed: 2 }),
    true,
  );
});
