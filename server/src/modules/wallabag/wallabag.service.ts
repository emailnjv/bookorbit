import { BadGatewayException, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { ConfigType } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';
import { storageConfig } from '../../config/config';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import { computeFileHash } from '../../common/utils/file-hash.utils';
import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RequestUser } from '../../common/types/request-user';
import { WallabagClientService, mergeState, remoteState, type Entry } from './wallabag-client.service';
import { WallabagRepository, type Connection, type StoredEntry } from './wallabag.repository';
import type { ConnectDto, ListArticlesDto, UpdateArticleDto } from './dto';

const metadataVersion = 1;

export function sourceOf(entry: Entry) {
  const clean = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
  const byline = Array.isArray(entry.published_by) ? entry.published_by : [entry.published_by];
  const url = URL.canParse(entry.url) ? new URL(entry.url) : null;
  const safe = url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  return {
    url: safe ? entry.url : null,
    authors: [...new Set(byline.map(clean).filter((name): name is string => !!name))],
    publishedAt: clean(entry.published_at),
    site: clean(entry.domain_name) ?? safe?.hostname ?? null,
    language: clean(entry.language),
  };
}

type SyncContext = {
  account: Connection;
  api: ReturnType<WallabagClientService['open']>;
  folder: Awaited<ReturnType<WallabagRepository['folder']>>;
  start: Date;
  processed: number;
  failed: number;
  total: number;
  membershipChanged: boolean;
};

@Injectable()
export class WallabagService {
  private readonly logger = new Logger(WallabagService.name);
  constructor(
    private readonly repo: WallabagRepository,
    private readonly client: WallabagClientService,
    private readonly changes: BookChangesService,
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
  ) {}
  access(user: RequestUser) {
    return this.repo.access(user);
  }
  assertAccess(user: RequestUser, id?: number) {
    return this.repo.assertAccess(user, id);
  }
  list(user: RequestUser, dto: ListArticlesDto) {
    return this.repo.list(user, dto);
  }
  edit(userId: number, bookId: number, dto: UpdateArticleDto) {
    return this.repo.edit(userId, bookId, dto);
  }
  async connect(userId: number, dto: ConnectDto) {
    const account = await this.client.connect(dto);
    await this.repo.connect(userId, join(this.storage.appDataPath, 'wallabag', String(userId)), account);
    await this.start(userId);
  }
  @Cron('0 */15 * * * *', { waitForCompletion: true })
  async scheduled() {
    let after = 0;
    for (;;) {
      const rows = await this.repo.due(after);
      if (!rows.length) return;
      after = rows[rows.length - 1].userId;
      await mapWithConcurrency(rows, 3, async ({ userId }) => {
        const started = Date.now();
        try {
          await this.start(userId, true);
        } catch (err) {
          this.logger.warn(
            `[wallabag.claim] [fail] userId=${userId} durationMs=${Date.now() - started} errorClass=${err instanceof Error ? err.constructor.name : 'Unknown'} error="Sync unavailable" - skipped sync`,
          );
        }
      });
    }
  }
  async start(userId: number, wait = false) {
    const account = await this.repo.claim(userId);
    const started = Date.now();
    const task = this.run(account).catch((err: unknown) =>
      this.logger.error(
        `[wallabag.sync] [fail] userId=${userId} durationMs=${Date.now() - started} errorClass=${err instanceof Error ? err.constructor.name : 'Unknown'} error="Cannot persist sync result" - sync interrupted`,
      ),
    );
    if (wait) await task;
  }
  private async run(account: Connection) {
    const { userId } = account,
      start = new Date();
    const full = !!account.checkpoint || !account.lastFull || !account.lastSync || start.getTime() - account.lastFull.getTime() > 86400000;
    this.logger.log(`[wallabag.sync] [start] userId=${userId} full=${full} - syncing articles`);
    let ctx: SyncContext | undefined;
    try {
      const api = this.client.open(account.url, account.credentials, (credentials) => this.repo.progress(account, { credentials }));
      const folder = await this.repo.folder(account);
      ctx = {
        account,
        api,
        folder,
        start: account.checkpoint ? new Date(account.checkpoint.start) : start,
        processed: account.checkpoint?.processed ?? 0,
        failed: 0,
        total: 0,
        membershipChanged: false,
      };
      await this.indexExistingFiles(account);
      await this.repo.captureFinished(userId);
      await this.pull(ctx, full ? 0 : Math.max(0, Math.floor(account.lastSync!.getTime() / 1000) - 60), full);
      await this.reconcile(ctx, false);
      if (full && !ctx.failed) await this.reconcile(ctx, true);
      await this.repo.progress(
        account,
        {
          checkpoint: null,
          processed: ctx.processed,
          failed: ctx.failed,
          total: ctx.total,
          ...(ctx.failed
            ? { error: 'Some articles failed. Sync again to retry.' }
            : { metadataVersion, lastSync: ctx.start, lastFull: full ? ctx.start : account.lastFull }),
        },
        true,
      );
      this.logger.log(
        `[wallabag.sync] [end] userId=${userId} durationMs=${Date.now() - start.getTime()} processed=${ctx.processed} failed=${ctx.failed} - sync completed`,
      );
    } catch (err) {
      const name = err instanceof Error ? err.constructor.name : 'Unknown';
      this.logger.error(
        `[wallabag.sync] [fail] userId=${userId} durationMs=${Date.now() - start.getTime()} errorClass=${name} error="${sanitizeLogValue(err instanceof BadGatewayException ? err.message : 'Wallabag sync interrupted')}" - sync failed`,
      );
      await this.repo.progress(account, { error: 'Sync failed. Check the connection and retry.' }, true);
    } finally {
      if (ctx?.membershipChanged) this.changes.notify({ userId });
    }
  }
  private async indexExistingFiles(account: Connection) {
    let after = 0;
    for (;;) {
      const files = await this.repo.missingHashes(account, after);
      if (!files.length) return;
      const hashes = await mapWithConcurrency(files, 4, async (file) => {
        const started = Date.now();
        try {
          return { id: file.id, hash: await computeFileHash(file.path) };
        } catch (err) {
          this.logger.warn(
            `[wallabag.hash] [fail] userId=${account.userId} bookId=${file.bookId} durationMs=${Date.now() - started} errorClass=${err instanceof Error ? err.constructor.name : 'Unknown'} error="Cannot read article file" - retry next sync`,
          );
          return null;
        }
      });
      await this.repo.saveHashes(
        account,
        hashes.filter((row) => row !== null),
      );
      after = files[files.length - 1].bookId;
      if (files.length < 50) return;
      await this.repo.progress(account, {});
    }
  }
  private async pull(ctx: SyncContext, since: number, full: boolean) {
    const { userId } = ctx.account;
    let lastHeartbeat = Date.now();
    for (let page = ctx.account.checkpoint?.page ?? 1; ; page++) {
      const data = await ctx.api.page(page, since);
      if (ctx.account.checkpoint && data.total !== ctx.account.checkpoint.total) {
        await this.repo.progress(ctx.account, { checkpoint: null });
        throw new BadGatewayException('Archive changed while paused');
      }
      ctx.total = data.total;
      const items = data._embedded.items;
      if (!items.length && data.total > 0) throw new BadGatewayException('Incomplete page');
      const rows = await this.repo.batch(
        userId,
        items.map((i) => i.id),
      );
      const byId = new Map(rows.map((row) => [row.remoteId, row]));
      const unchanged: number[] = [];
      for (const entry of items.sort((a, b) => Number(a.is_archived) - Number(b.is_archived))) {
        if (Date.now() - lastHeartbeat > 60000) {
          await this.repo.progress(ctx.account, { processed: ctx.processed });
          lastHeartbeat = Date.now();
        }
        const started = Date.now();
        try {
          const existing = byId.get(entry.id);
          if (
            existing &&
            !existing.dirty &&
            existing.digest === this.digest(entry) &&
            existing.archived === Boolean(entry.is_archived) &&
            existing.favorite === Boolean(entry.is_starred) &&
            JSON.stringify(existing.tags) === JSON.stringify(remoteState(entry).tags) &&
            entry.is_archived != null &&
            entry.is_starred != null
          ) {
            const source = sourceOf(entry);
            if (!existing.source || !isDeepStrictEqual(existing.source, source) || (existing.leadImage ?? null) !== (entry.preview_picture ?? null)) {
              await this.repo.saveSource(userId, existing.bookId, source, entry.content, entry.preview_picture ?? null);
            }
            unchanged.push(existing.bookId);
          } else await this.apply(ctx, entry, existing);
          ctx.processed++;
        } catch (err) {
          ctx.failed++;
          this.logger.warn(
            `[wallabag.convert] [fail] userId=${userId} durationMs=${Date.now() - started} errorClass=${err instanceof Error ? err.constructor.name : 'Unknown'} error="Article import failed" - retry on next sync`,
          );
        }
      }
      if (full) await this.repo.markSeen(userId, unchanged, ctx.start);
      const checkpoint =
        full && !ctx.failed && page < data.pages
          ? { metadataVersion, page: page + 1, processed: ctx.processed, total: ctx.total, start: ctx.start.toISOString() }
          : null;
      await this.repo.progress(ctx.account, { checkpoint, processed: ctx.processed, total: ctx.total, failed: ctx.failed });
      if (page >= data.pages) {
        if (ctx.processed + ctx.failed !== ctx.total) throw new BadGatewayException('Incomplete archive');
        return;
      }
    }
  }
  private async reconcile(ctx: SyncContext, missing: boolean) {
    const { userId } = ctx.account;
    let after = 0;
    for (;;) {
      const rows = await this.repo.pending(userId, after, missing ? ctx.start : undefined);
      if (!rows.length) return;
      for (const row of rows) {
        after = row.bookId;
        const entry = await ctx.api.get(row.remoteId);
        if (entry) {
          if (entry.id !== row.remoteId) throw new BadGatewayException();
          await this.apply(ctx, entry, row);
        } else if (missing && (await this.repo.remove(ctx.account, row))) {
          ctx.membershipChanged = true;
          await rm(join(ctx.folder.path, String(row.remoteId), 'article.epub'), { force: true });
        }
      }
      await this.repo.progress(ctx.account, {});
    }
  }
  private digest(entry: Entry) {
    return createHash('sha256')
      .update(JSON.stringify([entry.title, entry.url, entry.content]))
      .digest('hex');
  }
  private async apply(ctx: SyncContext, entry: Entry, previous?: StoredEntry) {
    if (
      !Number.isSafeInteger(entry.id) ||
      entry.id < 1 ||
      typeof entry.url !== 'string' ||
      !Array.isArray(entry.tags) ||
      entry.is_archived == null ||
      entry.is_starred == null
    )
      throw new BadGatewayException('Invalid Wallabag entry');
    const remote = remoteState(entry);
    const state = previous?.dirty ? mergeState(previous.base, previous, remote) : remote;
    if (JSON.stringify(state) !== JSON.stringify(remote)) await ctx.api.update(entry, state);
    const title = (entry.title || entry.url).slice(0, 1000);
    const digest = this.digest(entry);
    await this.repo.store(
      ctx.account,
      previous,
      { remoteId: entry.id, title, digest, source: sourceOf(entry), savedHtml: entry.content, leadImage: entry.preview_picture ?? null },
      state,
      ctx.start,
      ctx.folder,
    );
    if (!previous) ctx.membershipChanged = true;
  }
}
