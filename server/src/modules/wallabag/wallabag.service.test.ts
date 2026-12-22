import { computeFileHash } from '../../common/utils/file-hash.utils';
import { createHash } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { BadGatewayException } from '@nestjs/common';
import { WallabagClientService } from './wallabag-client.service';
import { WallabagService } from './wallabag.service';
import { WallabagRepository } from './wallabag.repository';
import { storageConfig } from '../../config/config';

async function fixture() {
  const api = { page: vi.fn(), get: vi.fn() };
  const account = { userId: 1, lastSync: null, lastFull: null, credentials: 'encrypted', url: 'https://example.org' };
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
    remove: vi.fn(),
  };
  const mod = await Test.createTestingModule({
    providers: [
      WallabagService,
      { provide: WallabagRepository, useValue: repository },
      { provide: WallabagClientService, useValue: { open: () => api } },
      { provide: storageConfig.KEY, useValue: {} },
    ],
  }).compile();
  return { service: mod.get(WallabagService), api, repository, account };
}
it('does not reconcile missing articles or advance the sync cursor on a partial archive', async () => {
  const { service, api, repository } = await fixture();
  api.page.mockResolvedValue({ total: 50, pages: 5, _embedded: { items: [] } });
  await service.start(1, true);
  expect(repository.pending).not.toHaveBeenCalled();
  expect(repository.remove).not.toHaveBeenCalled();
  expect(repository.progress).toHaveBeenLastCalledWith(1, { error: expect.any(String) }, true);
});
it('retains local articles when the individual deletion check fails', async () => {
  const { service, api, repository } = await fixture();
  api.page.mockResolvedValue({ total: 0, pages: 0, _embedded: { items: [] } });
  repository.pending.mockResolvedValueOnce([]).mockResolvedValueOnce([{ remoteId: 9, bookId: 4 }]);
  api.get.mockRejectedValue(new BadGatewayException());
  await service.start(1, true);
  expect(api.get).toHaveBeenCalledWith(9);
  expect(repository.remove).not.toHaveBeenCalled();
  expect(repository.progress).toHaveBeenLastCalledWith(1, { error: expect.any(String) }, true);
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
  expect(repository.progress).toHaveBeenLastCalledWith(1, expect.objectContaining({ lastSync: start, checkpoint: null, processed: 11 }), true);
  expect(repository.remove).not.toHaveBeenCalled();
});

it('indexes existing articles for KOReader even when Wallabag returns no changes', async () => {
  const { service, api, repository, account } = await fixture();
  const path = __filename;
  repository.missingHashes.mockResolvedValueOnce([{ id: 7, bookId: 8, path }]);
  api.page.mockResolvedValue({ total: 0, pages: 0, _embedded: { items: [] } });
  await service.start(1, true);
  expect(repository.saveHashes).toHaveBeenCalledWith(account, [{ id: 7, hash: await computeFileHash(path) }]);
});
