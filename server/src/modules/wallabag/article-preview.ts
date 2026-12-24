import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { load } from 'cheerio';
import { Permission } from '@bookorbit/types';
import { readFile } from 'node:fs/promises';
import { and, eq, sql, isNull, or, lt } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  books as b,
  bookMetadata as m,
  wallabagEntries as e,
  bookFiles as files,
  wallabagConnections as c,
  users,
  userPermissions,
} from '../../db/schema';
import { BookCoverStore } from '../book-cover-store/book-cover-store.service';
import { articleTitleCard } from './article-cover';
import { readChapter } from './article-recovery';
import { articleReady } from './wallabag.repository';
import { previewKey } from './article-browse';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';

export function chapterPreview(chapter: string) {
  const $ = load(chapter);
  $('script,style,nav,svg,head,noscript,[hidden],[aria-hidden="true"]').remove();
  const heading = $('body h1').first();
  const headline = heading.text().trim();
  heading.remove();
  $('br,p,div,li,h2,h3,blockquote').after('\n');
  const text = $('body').text().replace(/\s+/gu, ' ').trim();
  const word = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
  let words = 0;
  while (word.test(text)) words++;
  return { headline, firstPage: text.slice(0, 1200) || null, readingMinutes: words ? Math.ceil(words / 200) : null };
}

@Injectable()
export class ArticlePreview {
  private readonly logger = new Logger(ArticlePreview.name);
  constructor(
    @Inject(DB) private readonly db: NodePgDatabase<typeof schema>,
    private readonly covers: BookCoverStore,
  ) {}
  @Cron('*/10 * * * * *', { waitForCompletion: true })
  async prepare() {
    const rows = await this.db
      .select({
        userId: e.userId,
        bookId: e.bookId,
        path: files.absolutePath,
        key: sql<string>`${previewKey}`,
        site: sql<string | null>`${e.source}->>'site'`,
        title: m.title,
        source: m.coverSource,
        locked: m.lockedFields,
        coverAt: m.coverUpdatedAt,
      })
      .from(e)
      .innerJoin(c, eq(c.userId, e.userId))
      .innerJoin(users, eq(users.id, c.userId))
      .leftJoin(userPermissions, and(eq(userPermissions.userId, c.userId), eq(userPermissions.permissionName, Permission.WallabagSync)))
      .innerJoin(b, and(eq(b.id, e.bookId), eq(b.libraryId, c.libraryId)))
      .innerJoin(m, eq(m.bookId, e.bookId))
      .innerJoin(files, and(eq(files.id, b.primaryFileId), eq(files.bookId, e.bookId)))
      .where(
        and(
          eq(c.paused, false),
          eq(users.active, true),
          or(eq(users.isSuperuser, true), eq(userPermissions.permissionName, Permission.WallabagSync)),
          articleReady,
          sql`${e.previewVersion} is distinct from ${previewKey}`,
          or(isNull(e.previewRetryAt), lt(e.previewRetryAt, new Date())),
        ),
      )
      .orderBy(e.bookId)
      .limit(20);
    if (!rows.length) return;
    const start = Date.now();
    this.logger.log(`[article.preview] [start] count=${rows.length} - indexing active copies`);
    let failed = 0;
    for (const row of rows) {
      const scope = and(eq(e.bookId, row.bookId), eq(e.userId, row.userId));
      try {
        const { headline, ...preview } = chapterPreview(await readChapter(row.path));
        let generated = false;
        if (row.coverAt && row.source === 'extracted' && !row.locked?.includes('cover')) {
          const path = await this.covers.resolve(row.bookId, { medium: 'ebook', variant: 'cover' });
          if (path) {
            const art = await readFile(path);
            generated = art.equals(await articleTitleCard(headline || row.title || '', row.site ?? ''));
            if (!generated && row.title && headline !== row.title) generated = art.equals(await articleTitleCard(row.title, row.site ?? ''));
          }
        }
        await this.db
          .update(e)
          .set({ ...preview, previewVersion: row.key, generatedCoverAt: generated ? row.coverAt : null, previewRetryAt: null })
          .from(b)
          .innerJoin(m, eq(m.bookId, b.id))
          .where(and(scope, eq(b.id, e.bookId), sql`${previewKey}=${row.key}`));
      } catch (error) {
        failed++;
        await this.db
          .update(e)
          .set({ previewRetryAt: new Date(Date.now() + 3600000) })
          .where(scope);
        this.logger.warn(
          `[article.preview] [fail] userId=${row.userId} bookId=${row.bookId} durationMs=${Date.now() - start} errorClass=${error instanceof Error ? error.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : 'Preview unavailable')}" - retry later`,
        );
      }
    }
    this.logger.log(`[article.preview] [end] count=${rows.length} durationMs=${Date.now() - start} failed=${failed} - indexing complete`);
  }
}
