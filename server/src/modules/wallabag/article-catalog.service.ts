import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Permission, type KoreaderArticleEdit, type KoreaderArticleFilter, type KoreaderArticleResult } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { WallabagRepository } from './wallabag.repository';
import { ArticleCatalogRepository } from './article-catalog.repository';

export function resolveArticleEdit(
  edit: KoreaderArticleEdit,
  current: Pick<KoreaderArticleResult, 'value' | 'version' | 'editedAt'>,
  now: number,
): KoreaderArticleResult {
  const { field, value, baseVersion } = edit;
  const time = edit.editedAt ? Date.parse(edit.editedAt) : NaN;
  const reliable = time > 0 && time <= now;
  const newer = reliable && current.editedAt !== null && time > Date.parse(current.editedAt);
  const same = value === current.value;
  if (baseVersion > current.version || (baseVersion !== current.version && !newer) || (same && !newer)) {
    return { field, ...current, outcome: same ? 'unchanged' : 'keptServer' };
  }
  return { field, value, version: current.version + 1, editedAt: reliable ? new Date(time).toISOString() : null, outcome: 'applied' };
}

@Injectable()
export class ArticleCatalogService {
  private readonly logger = new Logger(ArticleCatalogService.name);

  constructor(
    private readonly catalog: ArticleCatalogRepository,
    private readonly repo: WallabagRepository,
  ) {}

  async list(user: RequestUser, query: { filter: KoreaderArticleFilter; before?: number; limit: number }) {
    if (!user.isSuperuser && !user.permissions?.includes(Permission.ArticleImport) && !user.permissions?.includes(Permission.WallabagSync))
      throw new ForbiddenException();
    const native = await this.catalog.native(user, query);
    const { libraryId } = user.isSuperuser || user.permissions.includes(Permission.WallabagSync) ? await this.repo.access(user) : { libraryId: null };
    if (!native && !libraryId) return { articles: [], connected: false, canDownload: false, nextBefore: null };
    const downloadAllowed = user.isSuperuser || user.permissions.includes(Permission.LibraryDownload);
    const { limit } = query;
    const rows = [...(native ?? []), ...(libraryId ? await this.catalog.list(user, libraryId, query) : [])].sort((a, b) => b.bookId - a.bookId);
    return {
      articles: rows.slice(0, limit),
      connected: true,
      canDownload: downloadAllowed,
      nextBefore: rows.length > limit ? rows[limit - 1].bookId : null,
    };
  }

  async detail(user: RequestUser, bookId: number) {
    const native = (await this.catalog.native(user, { limit: 1, filter: 'all' }, bookId))?.[0];
    if (native)
      return {
        article: { ...native, tags: [] as string[], native: true },
        canDownload: user.isSuperuser || user.permissions.includes(Permission.LibraryDownload),
      };
    const { libraryId, downloadAllowed } = await this.repo.assertAccess(user, bookId);
    if (!libraryId) throw new ForbiddenException();
    const article = await this.catalog.detail(user, libraryId, bookId);
    if (!article) throw new NotFoundException('Article unavailable');
    return { article, canDownload: downloadAllowed };
  }

  async assertDownload(user: RequestUser, bookId: number) {
    if (user.isSuperuser || user.permissions.includes(Permission.LibraryDownload)) return;
    const article = await this.catalog.hasArticle(user, bookId);
    if (article) throw new ForbiddenException();
  }

  async edit(user: RequestUser, bookId: number, edit: KoreaderArticleEdit) {
    const native = (await this.catalog.native(user, { limit: 1, filter: 'all' }, bookId))?.[0];
    if (!native) await this.repo.assertAccess(user, bookId);
    const started = Date.now();
    const ids = `bookId=${bookId} userId=${user.id} field=${edit.field}`;
    this.logger.log(`[article.sync_edit] [start] ${ids} - saving article change`);
    try {
      const result = await this.catalog.saveEdit(user.id, bookId, edit, (current) => resolveArticleEdit(edit, current, Date.now()), !!native);
      this.logger.log(`[article.sync_edit] [end] ${ids} durationMs=${Date.now() - started} outcome=${result.outcome} - article change resolved`);
      return result;
    } catch (error) {
      const errorClass = error instanceof Error ? error.name : 'Unknown';
      const message = sanitizeLogValue(error instanceof Error ? error.message : error);
      this.logger.error(
        `[article.sync_edit] [fail] ${ids} durationMs=${Date.now() - started} errorClass=${errorClass} error="${message}" - article change failed`,
      );
      throw error;
    }
  }
}
