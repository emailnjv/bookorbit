import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gt, lt, sql, ilike, or, inArray, count } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Permission, type ReportBrowse, type ReportListItem, type ReportPage, type ReportSeries } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import { bumpKoreaderHashRevisions } from '../../db/book-file-hash-history';
import * as schema from '../../db/schema';
import {
  books,
  bookMetadata,
  readingProgress as p,
  reportEditions as e,
  reportDefaults as d,
  reportIssues as i,
  reportSeries as s,
  reportImports as r,
  reportRestores,
  reportCleanup,
  wallabagEntries as w,
  wallabagConnections as c,
  reportDrafts as drafts,
} from '../../db/schema';
import { ReportAccess } from './report-access.service';
import { has } from './article-token.service';
import type { PreviewDto, RestoreDto, StateDto } from './dto/report.dto';
import { checkBody } from './article-import.service';

const summary = {
  bookId: e.bookId,
  issueId: e.issueId,
  title: e.title,
  source: e.source,
  status: e.status,
  edition: e.edition,
  editions: i.editions,
  series: s.name,
  issueDate: i.issueDate,
  favorite: e.favorite,
  archived: e.archived,
  progress: p.percentage,
};
const seriesJoin = and(eq(i.userId, s.userId), eq(i.seriesKey, s.key));
// Prefer the selected edition. A first issue without a ready edition still needs a status row.
const displayed = sql`case when ${d.edition} is null then ${e.edition}=${i.editions} else ${e.edition}=${d.edition} end`;
const size = 30;
@Injectable()
export class ReportLibraryRepository {
  private readonly logger = new Logger(ReportLibraryRepository.name);
  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    private readonly access: ReportAccess,
    private readonly libraries: LibraryScopeService,
  ) {}
  async series(actor: RequestUser, after?: string) {
    await this.access.library(actor);
    return this.db
      .select({ key: s.key, name: s.name })
      .from(s)
      .where(and(eq(s.userId, actor.id), after ? gt(s.key, after) : undefined))
      .orderBy(s.key)
      .limit(50);
  }
  async saveSeries(actor: RequestUser, data: ReportSeries, rename = false) {
    await this.access.writable(actor);
    const name = data.name.trim();
    if (rename) {
      const [item] = await this.db
        .update(s)
        .set({ name })
        .where(and(eq(s.userId, actor.id), eq(s.key, data.key)))
        .returning({ name: s.name, key: s.key });
      if (!item) throw new NotFoundException();
      return item;
    }
    const [item] = await this.db
      .insert(s)
      .values({ userId: actor.id, key: data.key, name })
      .onConflictDoNothing()
      .returning({ key: s.key, name: s.name });
    if (!item) throw new ConflictException('Series key already in use');
    return item;
  }
  async count(actor: RequestUser) {
    if (!has(actor, Permission.ArticleImport)) return 0;
    const visible = await this.access.visible(actor).catch((error: unknown) => {
      if (error instanceof ForbiddenException) return undefined;
      throw error;
    });
    if (!visible) return 0;
    const [row] = await this.db
      .select({ total: count() })
      .from(e)
      .innerJoin(books, eq(e.bookId, books.id))
      .innerJoin(i, and(eq(i.id, e.issueId), eq(i.userId, e.userId)))
      .leftJoin(d, and(eq(d.issueId, i.id), eq(d.userId, e.userId)))
      .where(and(visible, displayed));
    return row.total;
  }
  async browse(actor: RequestUser, query: ReportBrowse): Promise<ReportPage> {
    const { filter, seriesKey, before, origin } = query;
    const search = query.search?.trim();
    const pattern = '%' + search + '%';
    const state = (table: typeof e | typeof w) =>
      and(
        before ? and(lt(table.bookId, before), lt(books.id, before)) : undefined,
        filter === 'favorite'
          ? eq(table.favorite, true)
          : filter === 'archived' || filter === 'unread'
            ? eq(table.archived, filter === 'archived')
            : undefined,
      );
    const rows: ReportListItem[] = [];
    if (origin !== 'wallabag' && has(actor, Permission.ArticleImport)) {
      const visible = await this.access.visible(actor);
      rows.push(
        ...(await this.db
          .select(summary)
          .from(e)
          .innerJoin(books, eq(books.id, e.bookId))
          .innerJoin(i, and(eq(i.id, e.issueId), eq(i.userId, e.userId)))
          .leftJoin(d, and(eq(d.issueId, i.id), eq(d.userId, e.userId)))
          .leftJoin(s, seriesJoin)
          .leftJoin(p, and(eq(p.bookFileId, books.primaryFileId), eq(p.userId, actor.id)))
          .where(
            and(
              visible,
              displayed,
              state(e),
              seriesKey ? eq(i.seriesKey, seriesKey) : undefined,
              search ? or(ilike(e.title, pattern), ilike(s.name, pattern), ilike(e.source, pattern)) : undefined,
            ),
          )
          .orderBy(desc(e.bookId))
          .limit(size + 1)),
      );
    }
    if (!seriesKey && origin !== 'native' && has(actor, Permission.WallabagSync)) {
      const [connection] = await this.db.select({ id: c.libraryId }).from(c).where(eq(c.userId, actor.id));
      if (connection && (await this.libraries.canSee(actor, connection.id))) {
        const synced = await this.db
          .select({
            bookId: w.bookId,
            title: sql<string>`coalesce(${bookMetadata.title},${w.title})`,
            issueDate: bookMetadata.publishedDate,
            archived: w.archived,
            favorite: w.favorite,
            progress: p.percentage,
            job: w.job,
            primary: books.primaryFileId,
          })
          .from(w)
          .innerJoin(books, eq(books.id, w.bookId))
          .innerJoin(bookMetadata, eq(bookMetadata.bookId, w.bookId))
          .leftJoin(p, and(eq(p.bookFileId, books.primaryFileId), eq(p.userId, actor.id)))
          .where(
            and(
              eq(w.userId, actor.id),
              eq(books.libraryId, connection.id),
              state(w),
              search ? or(ilike(w.title, pattern), ilike(bookMetadata.title, pattern)) : undefined,
              ...buildContentFilterClauses(actor.contentFilters, this.db),
            ),
          )
          .orderBy(desc(w.bookId))
          .limit(size + 1);
        for (const { job, primary, ...row } of synced)
          rows.push({
            ...row,
            source: 'Wallabag',
            issueId: null,
            edition: 1,
            editions: 1,
            series: null,
            status: primary ? 'ready' : job === 'failed' ? 'failed' : 'queued',
          });
      }
    }
    rows.sort((a, b) => b.bookId - a.bookId);
    return { items: rows.slice(0, size), nextBefore: rows.length > size ? rows[size - 1].bookId : null };
  }
  async editions(actor: RequestUser, id: number, current = false, before?: number) {
    const visible = await this.access.visible(actor);
    const rows = await this.db
      .select({
        ...summary,
        fileId: books.primaryFileId,
        submittedAt: e.submittedAt,
        warnings: e.warnings,
        sourceUrl: e.sourceUrl,
        current: sql<boolean>`coalesce(${d.edition}=${e.edition},false)`,
        importId: sql<string>`(select ${r.id} from ${r} where ${r.userId}=${actor.id} and ${r.bookId}=${e.bookId} order by ${r.receivedAt} limit 1)`,
      })
      .from(e)
      .innerJoin(books, eq(books.id, e.bookId))
      .innerJoin(i, and(eq(i.id, e.issueId), eq(i.userId, e.userId)))
      .leftJoin(d, and(eq(d.issueId, i.id), eq(d.userId, e.userId)))
      .leftJoin(s, seriesJoin)
      .leftJoin(p, and(eq(p.bookFileId, books.primaryFileId), eq(p.userId, actor.id)))
      .where(and(visible, eq(i.id, id), current ? displayed : undefined, before ? lt(e.edition, before) : undefined))
      .orderBy(desc(e.edition))
      .limit(current ? 1 : size);
    if (!rows.length && !before) throw new NotFoundException();
    return rows;
  }
  async restore(actor: RequestUser, id: number, { edition, expectedCurrent }: RestoreDto) {
    const visible = await this.access.visible(actor);
    await this.db.transaction(async (tx) => {
      const [issue] = await tx
        .select()
        .from(i)
        .where(and(eq(i.userId, actor.id), eq(i.id, id)))
        .for('update');
      if (!issue) throw new ForbiddenException();
      const [entry] = await tx
        .select({ bookId: e.bookId })
        .from(e)
        .innerJoin(books, eq(books.id, e.bookId))
        .where(and(visible, eq(e.issueId, id), eq(e.edition, edition), eq(e.status, 'ready')));
      if (!entry) throw new ConflictException('Choose a ready edition');
      const [updated] = await tx
        .update(d)
        .set({ edition })
        .where(and(eq(d.userId, actor.id), eq(d.issueId, id), eq(d.edition, expectedCurrent)))
        .returning();
      if (!updated) throw new ConflictException('Default edition changed. Refresh and try again.');
      await tx
        .update(i)
        .set({ restoreBarrier: issue.editions })
        .where(and(eq(i.id, id), eq(i.userId, actor.id)));
      await tx.insert(reportRestores).values({ userId: actor.id, issueId: id, edition });
    });
  }
  async state(actor: RequestUser, bookId: number, { field, value }: StateDto) {
    const visible = await this.access.visible(actor);
    const [row] = await this.db
      .select({ id: e.bookId })
      .from(e)
      .innerJoin(books, eq(books.id, e.bookId))
      .where(and(visible, eq(e.bookId, bookId)));
    if (!row) throw new ForbiddenException();
    const version = `${field}Version` as const;
    await this.db
      .update(e)
      .set({ [field]: value, [version]: sql`${e[version]}+1`, [field + 'UpdatedAt']: new Date() })
      .where(and(eq(e.userId, actor.id), eq(e.bookId, bookId)));
  }
  async remove(actor: RequestUser, id: number, expected: number) {
    const visible = await this.access.visible(actor);
    const start = Date.now(),
      ids = 'userId=' + actor.id + ' issueId=' + id;
    this.logger.log('[report.delete] [start] ' + ids + ' editions=' + expected + ' - deleting issue');
    try {
      await this.db.transaction(async (tx) => {
        const match = and(eq(i.id, id), eq(i.userId, actor.id));
        const [issue] = await tx.select().from(i).where(match).for('update');
        if (!issue) throw new ForbiddenException();
        if (issue.editions !== expected) throw new ConflictException('Edition count changed');
        const [allowed] = await tx
          .select({ total: count() })
          .from(e)
          .innerJoin(books, eq(books.id, e.bookId))
          .where(and(visible, eq(e.issueId, id)));
        if (allowed.total !== expected) throw new ForbiddenException();
        for (;;) {
          const batch = await tx
            .select({ bookId: e.bookId, userId: e.userId, libraryId: books.libraryId })
            .from(e)
            .innerJoin(books, eq(books.id, e.bookId))
            .where(and(visible, eq(e.issueId, id)))
            .limit(100);
          if (!batch.length) break;
          await tx.insert(reportCleanup).values(batch.map(({ bookId, userId }) => ({ bookId, userId })));
          await tx.delete(books).where(
            and(
              eq(books.libraryId, batch[0].libraryId),
              inArray(
                books.id,
                batch.map((row) => row.bookId),
              ),
            ),
          );
          await bumpKoreaderHashRevisions(tx, [batch[0].libraryId]);
        }
        await tx.delete(i).where(match);
      });
      this.logger.log('[report.delete] [end] ' + ids + ' durationMs=' + (Date.now() - start) + ' removed=' + expected + ' - queued file cleanup');
    } catch (error) {
      this.logger.warn(
        '[report.delete] [fail] ' +
          ids +
          ' durationMs=' +
          (Date.now() - start) +
          ' errorClass=' +
          (error instanceof Error ? error.constructor.name : 'Unknown') +
          ' error="delete failed" - kept issue',
      );
      throw error;
    }
  }
  async stage(actor: RequestUser, dto: PreviewDto) {
    if (actor.articleToken?.seriesKey) throw new ForbiddenException();
    await this.access.writable(actor);
    if (!dto.body && !dto.sourceUrl) throw new BadRequestException();
    if (dto.body) checkBody(dto.body);
    const [draft] = await this.db
      .insert(drafts)
      .values({ userId: actor.id, body: dto.body, sourceUrl: dto.sourceUrl, expiresAt: new Date(Date.now() + 600000) })
      .returning({ id: drafts.id });
    return { url: '/articles?draft=' + draft.id };
  }
  async draft(actor: RequestUser, id: string) {
    await this.access.writable(actor);
    const [draft] = await this.db
      .delete(drafts)
      .where(and(eq(drafts.userId, actor.id), eq(drafts.id, id), gt(drafts.expiresAt, new Date())))
      .returning({ sourceUrl: drafts.sourceUrl, body: drafts.body });
    if (!draft) throw new NotFoundException('Share expired. Share the item again.');
    return draft;
  }
}
