import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { join } from 'node:path';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Permission, type ReportReceipt, type ReportSubmission } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { storageConfig } from '../../config/config';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  books,
  bookMetadata,
  libraries,
  libraryFolders,
  userLibraryAccess,
  reportImports as r,
  reportEditions as e,
  reportSeries as s,
  reportIssues as i,
  reportLibraries as l,
} from '../../db/schema';
import { refreshSortTitlesForBooks } from '../../db/book-sort-title';
import { digest, has } from './article-token.service';
import { ReportAccess } from './report-access.service';

type Tx = Parameters<Parameters<NodePgDatabase<typeof schema>['transaction']>[0]>[0];
function receipt(
  importId: string,
  issueId: number,
  edition: number,
  status: ReportReceipt['status'],
  warnings: string[],
  result: ReportReceipt['result'] = 'unchanged',
): ReportReceipt {
  return { importId, issueId, edition, status, warnings, result, url: '/articles/issues/' + issueId };
}

@Injectable()
export class ArticleImportRepository {
  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
    private readonly access: ReportAccess,
  ) {}
  private async library(tx: Tx, userId: number, root: string) {
    const [existing] = await tx.select().from(l).where(eq(l.userId, userId));
    if (existing) return existing;
    const [{ libraryId }] = await tx
      .insert(libraries)
      .values({ name: 'Reports (' + userId + ')', readOnly: true, scanMode: 'manual', watch: false })
      .returning({ libraryId: libraries.id });
    const [{ folderId }] = await tx.insert(libraryFolders).values({ libraryId, path: root }).returning({ folderId: libraryFolders.id });
    await tx.insert(userLibraryAccess).values({ userId, libraryId, accessLevel: 'viewer' });
    await tx.insert(l).values({ userId, libraryId, folderId });
    return { libraryId, folderId };
  }
  private async issue(tx: Tx, actor: RequestUser, dto: ReportSubmission) {
    const { seriesKey, issueDate, issueId } = dto,
      userId = actor.id;
    if (issueId) {
      const [issue] = await tx
        .select()
        .from(i)
        .where(and(eq(i.userId, userId), eq(i.id, issueId)))
        .for('update');
      if (!issue) throw new ForbiddenException();
      return issue;
    }
    if (seriesKey) {
      const [series] = await tx
        .select()
        .from(s)
        .where(and(eq(s.userId, userId), eq(s.key, seriesKey)));
      if (!series) {
        if (!has(actor, Permission.ArticleSeriesCreate) || (actor.articleToken && !actor.articleToken.createSeries))
          throw new ForbiddenException('Create this series in BookOrbit first');
        if (!dto.seriesName) throw new BadRequestException('Supply a name for the new series');
        await tx.insert(s).values({ userId, key: seriesKey, name: dto.seriesName.trim() }).onConflictDoNothing();
      }
      const [issue] = await tx
        .select()
        .from(i)
        .where(and(eq(i.userId, userId), eq(i.seriesKey, seriesKey), eq(i.issueDate, issueDate!)))
        .for('update');
      if (issue) return issue;
    }
    const [created] = await tx.insert(i).values({ userId, seriesKey, issueDate }).returning();
    return created;
  }
  async accept(
    actor: RequestUser,
    dto: ReportSubmission,
    value: { title: string; source: string; sourceUrl: string | null; body: string; format: ReportSubmission['format'] },
    fingerprint: string,
  ) {
    const userId = actor.id,
      integration = actor.articleToken?.id ?? 0;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(1129271890,${userId})`);
      const [previous] = await tx
        .select({ id: r.id, digest: r.digest, issueId: e.issueId, edition: e.edition, status: e.status, warnings: e.warnings })
        .from(r)
        .innerJoin(e, eq(e.bookId, r.bookId))
        .where(and(eq(r.userId, userId), eq(r.integration, integration), eq(r.deliveryId, dto.deliveryId)));
      if (previous) {
        if (previous.digest !== fingerprint) throw new ConflictException('Content changed. Send with a new delivery ID');
        return receipt(previous.id, previous.issueId, previous.edition, previous.status, previous.warnings);
      }
      const recent = await tx
        .select({ id: r.id })
        .from(r)
        .where(and(eq(r.userId, userId), gt(r.receivedAt, new Date(Date.now() - 60000))))
        .limit(30);
      if (recent.length === 30) throw new HttpException('Retry in a minute', 429);
      const issue = await this.issue(tx, actor, dto);
      const content = digest(JSON.stringify(value));
      const [prior] = await tx
        .select({ bookId: e.bookId, edition: e.edition, status: e.status, warnings: e.warnings })
        .from(e)
        .where(and(eq(e.userId, userId), eq(e.issueId, issue.id), eq(e.digest, content)));
      const save = async (bookId: number) => {
        const [item] = await tx
          .insert(r)
          .values({ userId, integration, deliveryId: dto.deliveryId, bookId, digest: fingerprint })
          .returning({ id: r.id });
        return item.id;
      };
      if (prior) return receipt(await save(prior.bookId), issue.id, prior.edition, prior.status, prior.warnings);
      const root = join(this.storage.appDataPath, 'reports', String(userId));
      const { libraryId, folderId } = await this.library(tx, userId, root);
      const edition = issue.editions + 1;
      const [{ bookId }] = await tx
        .insert(books)
        .values({ libraryId, libraryFolderId: folderId, folderPath: join(root, String(issue.id), String(edition)), status: 'processing' })
        .returning({ bookId: books.id });
      await tx
        .update(books)
        .set({ folderPath: join(root, String(bookId)) })
        .where(eq(books.id, bookId));
      await tx
        .insert(bookMetadata)
        .values({ bookId, title: value.title + ' (edition ' + edition + ')', publisher: value.source, publishedDate: issue.issueDate })
        .returning({ id: bookMetadata.bookId });
      await refreshSortTitlesForBooks(tx, [bookId]);
      await tx.insert(e).values({ ...value, userId, bookId, issueId: issue.id, edition, digest: content });
      await tx
        .update(i)
        .set({ editions: edition })
        .where(and(eq(i.id, issue.id), eq(i.userId, userId)));
      return receipt(await save(bookId), issue.id, edition, 'queued', [], edition === 1 ? 'issue_created' : 'edition_added');
    });
  }
  async status(actor: RequestUser, id: string, retry = false) {
    const visible = await this.access.visible(actor);
    const [row] = await this.db
      .select({ bookId: e.bookId, issueId: e.issueId, edition: e.edition, status: e.status, warnings: e.warnings })
      .from(r)
      .innerJoin(e, eq(e.bookId, r.bookId))
      .innerJoin(books, eq(books.id, e.bookId))
      .where(and(visible, eq(r.id, id), eq(r.userId, actor.id), actor.articleToken ? eq(r.integration, actor.articleToken.id) : undefined));
    if (!row) throw new NotFoundException();
    if (retry) {
      const [changed] = await this.db
        .update(e)
        .set({ status: 'queued', nextRun: new Date(), attempts: 0, claimToken: null, warnings: [] })
        .where(and(eq(e.userId, actor.id), eq(e.bookId, row.bookId), eq(e.status, 'failed')))
        .returning({ id: e.bookId });
      if (!changed) throw new ConflictException('This article is not awaiting retry');
      return receipt(id, row.issueId, row.edition, 'queued', []);
    }
    return receipt(id, row.issueId, row.edition, row.status, row.warnings);
  }
}
