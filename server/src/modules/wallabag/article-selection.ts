import { Inject, Injectable, Logger, ForbiddenException, BadRequestException, NotFoundException, ConflictException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, gt, lt, sql, inArray, count } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { ArticleBulkChange, ArticleBulkProgress, ArticleSelection } from '@bookorbit/types';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  wallabagEntries as e,
  articleSelections as selections,
  articleSelectionItems as items,
  collections,
  collectionBooks,
  userBookStatus,
} from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { ArticleBrowse, articleQuery, articleWhere } from './article-browse';
import type { ArticleSelectDto } from './dto/article-browse.dto';
type Database = NodePgDatabase<typeof schema>;
const lifetime = () => new Date(Date.now() + 3600000);
const owner = (id: string, userId: number) => and(eq(selections.userId, userId), eq(selections.id, id), gt(selections.expires, new Date()));
const batchSize = 100;

function normalize(input: ArticleBulkChange): ArticleBulkChange {
  const { action, collectionIds, tags } = input;
  if (action === 'addTags' || action === 'removeTags') {
    if (!tags?.length) throw new BadRequestException('Choose tags');
    return { action, tags: [...new Set(tags.map((s) => s.trim()))].sort() };
  }
  if (action === 'addCollections' || action === 'removeCollections') {
    if (!collectionIds?.length) throw new BadRequestException('Choose collections');
    return { action, collectionIds };
  }
  return { action };
}
@Injectable()
export class ArticleSelections {
  private readonly logger = new Logger(ArticleSelections.name);
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly browse: ArticleBrowse,
    private readonly changes: BookChangesService,
  ) {}
  @Cron('0 */5 * * * *', { waitForCompletion: true })
  async expire() {
    const ids = this.db.select({ id: selections.id }).from(selections).where(lt(selections.expires, new Date())).limit(50);
    await this.db.delete(selections).where(inArray(selections.id, ids));
  }
  async read(user: RequestUser, id: string) {
    const [row] = await this.db.select().from(selections).where(owner(id, user.id));
    if (!row) throw new NotFoundException('Selection expired. Select articles again.');
    return row;
  }
  async freeze(user: RequestUser, dto: ArticleSelectDto): Promise<ArticleSelection> {
    const library = await this.browse.library(user);
    const where = articleWhere(this.db, user, library, dto.filters);
    return this.db.transaction(async (tx) => {
      const [selection] = await tx
        .insert(selections)
        .values({ userId: user.id, filters: dto.filters, expires: lifetime() })
        .returning({ id: selections.id });
      const { id } = selection;
      const targets = articleQuery(
        tx
          .select({ selectionId: sql<string>`${id}::uuid`.as('selection_id'), bookId: e.bookId })
          .from(e)
          .$dynamic(),
      ).where(and(where, dto.ids ? inArray(e.bookId, dto.ids) : undefined));
      await tx.insert(items).select(targets);
      const [result] = await tx.select({ total: count() }).from(items).where(eq(items.selectionId, id));
      if (!result.total) throw new ConflictException('No selected articles still match');
      const total = dto.ids?.length ?? result.total;
      await tx
        .update(selections)
        .set({ total, processed: total - result.total })
        .where(owner(id, user.id));
      return { id, total };
    });
  }
  async apply(user: RequestUser, id: string, input: ArticleBulkChange): Promise<ArticleBulkProgress> {
    const change = normalize(input);
    const library = await this.browse.library(user);
    const start = Date.now();
    const event = `[article.bulk]`;
    const ids = `userId=${user.id} selectionId=${id} action=${change.action}`;
    this.logger.log(`${event} [start] ${ids} - processing selection`);
    try {
      const result = await this.db.transaction(async (tx) => {
        const [selection] = await tx.select().from(selections).where(owner(id, user.id)).for('update');
        if (!selection) throw new NotFoundException('Selection expired. Select articles again.');
        if (selection.change && !isDeepStrictEqual(selection.change, change)) throw new ConflictException('Selection already used');
        const page = await tx
          .select({ id: items.bookId })
          .from(items)
          .where(and(eq(items.selectionId, id), gt(items.bookId, selection.after)))
          .orderBy(items.bookId)
          .limit(batchSize);
        const eligible = page.length
          ? await articleQuery(tx.select({ id: e.bookId }).from(e).$dynamic())
              .where(
                and(
                  articleWhere(tx, user, library, selection.filters),
                  inArray(
                    e.bookId,
                    page.map((x) => x.id),
                  ),
                ),
              )
              .orderBy(e.bookId)
              .for('update', { of: e })
          : [];
        const updated = eligible.length
          ? await this.update(
              tx,
              user.id,
              eligible.map((x) => x.id),
              change,
            )
          : 0;
        const processed = selection.processed + page.length;
        const succeeded = selection.succeeded + updated;
        const failed = selection.failed + eligible.length - updated;
        const done = processed >= selection.total;
        await tx
          .update(selections)
          .set({ processed, succeeded, failed, after: page.at(-1)?.id ?? selection.after, change, expires: lifetime() })
          .where(eq(selections.id, id));
        return { processed, succeeded, failed, skipped: processed - succeeded - failed, done };
      });
      if (change.collectionIds) this.changes.notify({ userId: user.id });
      this.logger.log(
        `${event} [end] ${ids} durationMs=${Date.now() - start} processed=${result.processed} succeeded=${result.succeeded} failed=${result.failed} skipped=${result.skipped} - selection processed`,
      );
      return result;
    } catch (error) {
      this.logger.warn(
        `${event} [fail] ${ids} durationMs=${Date.now() - start} errorClass=${error instanceof Error ? error.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : 'Bulk update failed')}" - update failed`,
      );
      throw error;
    }
  }
  private async update(tx: Database, userId: number, bookIds: number[], change: ArticleBulkChange) {
    const { action, collectionIds, tags } = change;
    if (collectionIds) {
      const owned = await tx
        .select({ id: collections.id })
        .from(collections)
        .where(and(eq(collections.userId, userId), inArray(collections.id, collectionIds)))
        .for('share');
      if (owned.length !== collectionIds.length) throw new ForbiddenException('Check collection access');
      if (action === 'addCollections')
        await tx
          .insert(collectionBooks)
          .values(collectionIds.flatMap((collectionId) => bookIds.map((bookId) => ({ collectionId, bookId }))))
          .onConflictDoNothing();
      else
        await tx.delete(collectionBooks).where(and(inArray(collectionBooks.collectionId, collectionIds), inArray(collectionBooks.bookId, bookIds)));
      return bookIds.length;
    }
    const changes: Partial<typeof e.$inferInsert> = { dirty: true };
    const archive = action === 'archive' || action === 'unarchive';
    if (archive) changes.archived = action === 'archive';
    else if (!tags) changes.favorite = action === 'favorite';
    const newTags = tags
      ? sql`array[${sql.join(
          tags.map((tag) => sql`${tag}`),
          sql`,`,
        )}]::text[]`
      : undefined;
    const merged = tags
      ? sql`array(select distinct tag from unnest(${action === 'addTags' ? sql`${e.tags} || ${newTags}` : e.tags}) tag where ${action === 'removeTags' ? sql`tag <> all(${newTags})` : sql`true`} order by tag)`
      : undefined;
    const rows = await tx
      .update(e)
      .set({
        ...changes,
        revision: sql`${e.revision}+1`,
        tags: merged,
        ...(archive
          ? { archivedVersion: sql`${e.archivedVersion}+1`, archivedUpdatedAt: new Date() }
          : tags
            ? {}
            : { favoriteVersion: sql`${e.favoriteVersion}+1`, favoriteUpdatedAt: new Date() }),
      })
      .where(and(eq(e.userId, userId), inArray(e.bookId, bookIds), merged ? sql`cardinality(${merged})<=100` : undefined))
      .returning({ id: e.bookId });
    if (action === 'unarchive')
      await tx
        .update(userBookStatus)
        .set({ status: 'unread', source: 'auto', finishedAt: null })
        .where(and(eq(userBookStatus.userId, userId), eq(userBookStatus.status, 'read'), inArray(userBookStatus.bookId, bookIds)));
    return rows.length;
  }
}
