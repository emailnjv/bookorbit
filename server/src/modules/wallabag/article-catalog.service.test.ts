import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { ArticleCatalogRepository } from './article-catalog.repository';
import { Test } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import type { KoreaderArticleEdit } from '@bookorbit/types';
import { DB } from '../../db';
import { WallabagRepository } from './wallabag.repository';
import { resolveArticleEdit, ArticleCatalogService } from './article-catalog.service';

const now = Date.parse('2026-12-01T12:00:00Z');
const earlier = '2026-12-01T09:00:00.000Z';
const later = '2026-12-01T10:00:00.000Z';
const server = { value: false, version: 3, editedAt: earlier };
const edit: KoreaderArticleEdit = { field: 'favorite', value: true, baseVersion: 2, editedAt: later };

describe('offline article changes', () => {
  it('uses the original edit time on conflicting changes and acknowledges replays', () => {
    const saved = resolveArticleEdit(edit, server, now);
    expect(saved).toEqual({ field: 'favorite', value: true, version: 4, editedAt: later, outcome: 'applied' });
    expect(resolveArticleEdit(edit, saved, now)).toEqual({ ...saved, outcome: 'unchanged' });
    expect(resolveArticleEdit({ ...edit, value: false, editedAt: earlier }, saved, now)).toEqual({ ...saved, outcome: 'keptServer' });
  });
  it.each([earlier, null, 'invalid', '2027-01-01T00:00:00Z'])('keeps the server when time is tied or unreliable (%s)', (editedAt) => {
    expect(resolveArticleEdit({ ...edit, editedAt }, server, now)).toMatchObject({ ...server, outcome: 'keptServer' });
  });
  it('accepts offline edits without a reliable clock if the field is unchanged', () => {
    expect(resolveArticleEdit({ ...edit, baseVersion: 3, editedAt: null }, server, now)).toMatchObject({ value: true, version: 4, editedAt: null });
    expect(resolveArticleEdit(edit, { ...server, editedAt: null }, now).outcome).toBe('keptServer');
  });
  it('remembers a newer matching edit without accepting older retries', () => {
    const agreed = resolveArticleEdit({ ...edit, value: false }, server, now);
    expect(agreed.editedAt).toBe(later);
    expect(resolveArticleEdit({ ...edit, baseVersion: 3, editedAt: earlier }, agreed, now).outcome).toBe('keptServer');
  });
  it('checks access before listing, reading or writing article rows', async () => {
    const repo = { assertAccess: vi.fn().mockRejectedValue(new ForbiddenException()) };
    const db = { transaction: vi.fn(), select: vi.fn() };
    const mod = await Test.createTestingModule({
      providers: [
        { provide: LibraryScopeService, useValue: {} },
        ArticleCatalogRepository,
        ArticleCatalogService,
        { provide: WallabagRepository, useValue: repo },
        { provide: DB, useValue: db },
      ],
    }).compile();
    const service = mod.get(ArticleCatalogService);
    const user = { id: 123 } as never;
    await expect(service.edit(user, 9, edit)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.detail(user, 9)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.list(user, { filter: 'all', limit: 10 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.transaction).not.toHaveBeenCalled();
    expect(db.select).not.toHaveBeenCalled();
    await mod.close();
  });
});
