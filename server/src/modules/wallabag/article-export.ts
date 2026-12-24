import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ZipArchive } from 'archiver';
import { stat } from 'node:fs/promises';
import type { FastifyReply } from 'fastify';
import { and, eq, gt } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { wallabagEntries as e, books, bookFiles, articleSelectionItems as items } from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { BookService } from '../book/book.service';
import { articleReady } from './wallabag.repository';
import { ArticleBrowse, articleWhere, articleQuery } from './article-browse';
import { ArticleSelections } from './article-selection';
import { EXPORT_LIMITS, writeExportZip } from '../../common/utils/export-zip';

@Injectable()
export class ArticleExport {
  private readonly logger = new Logger(ArticleExport.name);
  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    private readonly browse: ArticleBrowse,
    private readonly selections: ArticleSelections,
    private readonly booksService: BookService,
  ) {}
  private async plan(user: RequestUser, id: string) {
    const library = await this.browse.library(user);
    const selection = await this.selections.read(user, id);
    const files: { absolutePath: string; zipPath: string; size: number }[] = [];
    let after = 0;
    const batchSize = EXPORT_LIMITS.MAX_BOOKS + 1;
    while (true) {
      const rows = await articleQuery(this.db.select({ bookId: e.bookId, absolutePath: bookFiles.absolutePath }).from(e).$dynamic())
        .innerJoin(items, and(eq(items.selectionId, id), eq(items.bookId, e.bookId)))
        .innerJoin(bookFiles, and(eq(bookFiles.id, books.primaryFileId), eq(bookFiles.bookId, e.bookId)))
        .where(and(articleWhere(this.db, user, library, selection.filters), gt(e.bookId, after), articleReady, eq(bookFiles.format, 'epub')))
        .orderBy(e.bookId)
        .limit(batchSize);
      const available = await mapWithConcurrency(rows, 6, async (row) => {
        const info = await stat(row.absolutePath).catch(() => null);
        if (!info?.isFile() || !info.size) return null;
        return { ...row, zipPath: `article-${row.bookId}.epub`, size: info.size };
      });
      files.push(...available.filter((file) => file != null));
      if (files.length > EXPORT_LIMITS.MAX_BOOKS) throw new BadRequestException('Select at most 250 ready articles per ZIP.');
      if (rows.length < batchSize) break;
      after = rows[rows.length - 1].bookId;
    }
    const bytes = files.reduce((sum, file) => sum + file.size, 0);
    if (bytes > EXPORT_LIMITS.MAX_PROJECTED_BYTES) throw new BadRequestException('Select fewer articles. ZIP limit is 8 GiB.');
    return { files, preview: { eligible: files.length, skipped: selection.total - files.length, bytes } };
  }
  async preview(user: RequestUser, id: string) {
    return (await this.plan(user, id)).preview;
  }
  async download(user: RequestUser, id: string, reply: FastifyReply) {
    const start = Date.now();
    const release = this.booksService.acquireExportSlot(user.id);
    const archive = new ZipArchive({ zlib: { level: 0 } });
    let notifyClosed!: () => void;
    const closed = new Promise<void>((resolve) => {
      notifyClosed = resolve;
    });
    const abort = () => {
      archive.abort();
      notifyClosed();
    };
    reply.raw.once('close', abort);
    this.logger.log(`[article.export] [start] userId=${user.id} selectionId=${id} - preparing ZIP`);
    try {
      const { files, preview } = await this.plan(user, id);
      if (!files.length) throw new BadRequestException('No ready articles to export');
      if (reply.raw.destroyed) return;
      await Promise.race([writeExportZip(reply, archive, files, 'articles.zip'), closed]);
      if (reply.raw.destroyed && !reply.raw.writableFinished) {
        this.logger.log(
          `[article.export] [end] userId=${user.id} selectionId=${id} durationMs=${Date.now() - start} disconnected=true - download cancelled`,
        );
        return;
      }
      this.logger.log(
        `[article.export] [end] userId=${user.id} selectionId=${id} durationMs=${Date.now() - start} files=${files.length} skipped=${preview.skipped} - export complete`,
      );
    } catch (error) {
      this.logger.warn(
        `[article.export] [fail] userId=${user.id} selectionId=${id} durationMs=${Date.now() - start} errorClass=${error instanceof Error ? error.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : 'Export failed')}" - export failed`,
      );
      if (reply.raw.headersSent) reply.raw.destroy();
      else throw error;
    } finally {
      reply.raw.off('close', abort);
      release();
    }
  }
}
