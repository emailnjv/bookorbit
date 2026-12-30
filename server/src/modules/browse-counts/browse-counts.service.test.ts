import { Permission } from '@bookorbit/types';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import { BrowseCountsService } from './browse-counts.service';

function reqUser(id = 7, permissions: Permission[] = []) {
  return { id, isSuperuser: false, permissions, contentFilters: undefined } as never;
}

function makeService() {
  const authorsService = { countAll: vi.fn().mockResolvedValue(1234) };
  const seriesService = { countByKind: vi.fn().mockResolvedValue({ books: 300, periodicals: 12 }) };
  const annotationHubService = { countActive: vi.fn().mockResolvedValue(18000) };
  const taxonomyService = { countVisible: vi.fn().mockResolvedValue(87) };
  const articleBrowse = { countVisible: vi.fn().mockResolvedValue(34) };
  const vocabulary = { countActive: vi.fn().mockResolvedValue(5) };
  const bookChanges = new BookChangesService();
  const service = new BrowseCountsService(
    authorsService as never,
    seriesService as never,
    annotationHubService as never,
    taxonomyService as never,
    articleBrowse as never,
    bookChanges,
    vocabulary as never,
  );
  service.onModuleInit();
  return { vocabulary, service, authorsService, seriesService, annotationHubService, taxonomyService, articleBrowse, bookChanges };
}

describe('BrowseCountsService', () => {
  it('isolates the vocabulary total by permission and refreshes after a device import', async () => {
    const { service, vocabulary, bookChanges } = makeService();
    const user = reqUser(7, [Permission.Vocabulary]);
    expect((await service.getCounts(user)).vocabulary).toBe(5);
    expect((await service.getCounts(reqUser())).vocabulary).toBeUndefined();
    expect(vocabulary.countActive).toHaveBeenCalledTimes(1);
    vocabulary.countActive.mockResolvedValueOnce(0);
    bookChanges.notify({ userId: 7 });
    expect((await service.getCounts(user)).vocabulary).toBe(0);
  });

  it('returns the browse totals for the user', async () => {
    const { service, seriesService, annotationHubService, taxonomyService } = makeService();

    // `series` keeps counting both kinds, for clients that know no magazines.
    await expect(service.getCounts(reqUser())).resolves.toEqual({
      authors: 1234,
      series: 312,
      bookSeries: 300,
      magazines: 12,
      annotations: 18000,
      genres: 87,
      articles: 0,
    });
    expect(seriesService.countByKind).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }));
    expect(annotationHubService.countActive).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }));
    expect(taxonomyService.countVisible).toHaveBeenCalledWith('genre', expect.objectContaining({ id: 7 }));
  });

  it('caches visible article totals only for authorized viewers and refreshes on sync', async () => {
    const { service, articleBrowse, bookChanges } = makeService();
    const reader = reqUser(7, [Permission.WallabagSync]);
    expect((await service.getCounts(reader)).articles).toBe(34);
    expect((await service.getCounts(reqUser(7))).articles).toBe(0);
    expect((await service.getCounts(reader)).articles).toBe(34);
    expect(articleBrowse.countVisible).toHaveBeenCalledTimes(1);
    expect(articleBrowse.countVisible).toHaveBeenCalledWith(reader);
    articleBrowse.countVisible.mockResolvedValueOnce(35);
    bookChanges.notify({ userId: 7 });
    expect((await service.getCounts(reader)).articles).toBe(35);
  });

  it('serves repeat requests from the cache instead of re-querying', async () => {
    const { service, authorsService, seriesService, annotationHubService } = makeService();

    await service.getCounts(reqUser());
    await service.getCounts(reqUser());

    expect(authorsService.countAll).toHaveBeenCalledTimes(1);
    expect(seriesService.countByKind).toHaveBeenCalledTimes(1);
    expect(annotationHubService.countActive).toHaveBeenCalledTimes(1);
  });

  it('caches per user so one user never sees the totals of another', async () => {
    const { service, authorsService } = makeService();
    authorsService.countAll.mockResolvedValueOnce(10).mockResolvedValueOnce(20);

    const first = await service.getCounts(reqUser(1));
    const second = await service.getCounts(reqUser(2));

    expect(first.authors).toBe(10);
    expect(second.authors).toBe(20);
  });

  it.each([{ bookIds: [1] }, { libraryIds: [7] }, { everyone: true as const }])('counts again for every user after %o', async (change) => {
    const { service, authorsService, bookChanges } = makeService();
    await service.getCounts(reqUser(1));
    await service.getCounts(reqUser(2));
    authorsService.countAll.mockResolvedValue(1235);

    bookChanges.notify(change);

    expect((await service.getCounts(reqUser(1))).authors).toBe(1235);
    expect((await service.getCounts(reqUser(2))).authors).toBe(1235);
  });

  it('counts again only for the reader a change concerns', async () => {
    const { service, authorsService, bookChanges } = makeService();
    await service.getCounts(reqUser(1));
    await service.getCounts(reqUser(2));

    bookChanges.notify({ userId: 1 });
    await service.getCounts(reqUser(1));
    await service.getCounts(reqUser(2));

    expect(authorsService.countAll).toHaveBeenCalledTimes(3);
  });

  it('neither joins nor keeps a count that began before the change', async () => {
    const { service, authorsService, bookChanges } = makeService();
    let finishOld!: (total: number) => void;
    authorsService.countAll.mockReturnValueOnce(new Promise<number>((resolve) => (finishOld = resolve))).mockResolvedValue(11);
    const old = service.getCounts(reqUser());

    bookChanges.notify({ bookIds: [1] });
    const fresh = await service.getCounts(reqUser());
    finishOld(10);
    await old;

    expect(fresh.authors).toBe(11);
    expect((await service.getCounts(reqUser())).authors).toBe(11);
    expect(authorsService.countAll).toHaveBeenCalledTimes(2);
  });

  it('stops listening on shutdown', async () => {
    const { service, authorsService, bookChanges } = makeService();
    await service.getCounts(reqUser());

    service.onModuleDestroy();
    bookChanges.notify({ everyone: true });
    await service.getCounts(reqUser());

    expect(authorsService.countAll).toHaveBeenCalledTimes(1);
  });
});
