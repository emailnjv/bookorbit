import { BadGatewayException, Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { ConfigType } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { storageConfig } from '../../config/config';
import { computeFileHash } from '../../common/utils/file-hash.utils';
import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { articleEpub } from './article-epub';
import { WallabagClientService, mergeState, remoteState, type Entry } from './wallabag-client.service';
import { WallabagRepository, type Connection, type StoredEntry } from './wallabag.repository';
import type { ConnectDto, ListArticlesDto, UpdateArticleDto } from './dto';

type SyncContext = {
  account: Connection;
  api: ReturnType<WallabagClientService['open']>;
  folder: Awaited<ReturnType<WallabagRepository['folder']>>;
  start: Date;
  processed: number;
  failed: number;
  total: number;
};

@Injectable()
export class WallabagService {
  private readonly logger = new Logger(WallabagService.name);
  constructor(
    private readonly repo: WallabagRepository,
    private readonly client: WallabagClientService,
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
  ) {}
  list(userId: number, dto: ListArticlesDto) {
    return this.repo.list(userId, dto);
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
    try {
      const api = this.client.open(account.url, account.credentials, (credentials) => this.repo.progress(userId, { credentials }));
      const folder = await this.repo.folder(account);
      const ctx: SyncContext = {
        account,
        api,
        folder,
        start: account.checkpoint ? new Date(account.checkpoint.start) : start,
        processed: account.checkpoint?.processed ?? 0,
        failed: 0,
        total: 0,
      };
      await this.indexExistingFiles(account);
      await this.repo.captureFinished(userId);
      await this.pull(ctx, full ? 0 : Math.max(0, Math.floor(account.lastSync!.getTime() / 1000) - 60), full);
      await this.reconcile(ctx, false);
      if (full && !ctx.failed) await this.reconcile(ctx, true);
      await this.repo.progress(
        userId,
        {
          checkpoint: null,
          processed: ctx.processed,
          failed: ctx.failed,
          total: ctx.total,
          ...(ctx.failed
            ? { error: 'Some articles failed. Sync again to retry.' }
            : { lastSync: ctx.start, lastFull: full ? ctx.start : account.lastFull }),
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
      await this.repo.progress(userId, { error: 'Sync failed. Check the connection and retry.' }, true);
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
      await this.repo.progress(account.userId, {});
    }
  }
  private async pull(ctx: SyncContext, since: number, full: boolean) {
    const { userId } = ctx.account;
    let lastHeartbeat = Date.now();
    for (let page = ctx.account.checkpoint?.page ?? 1; ; page++) {
      const data = await ctx.api.page(page, since);
      if (ctx.account.checkpoint && data.total !== ctx.account.checkpoint.total) {
        await this.repo.progress(userId, { checkpoint: null });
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
          await this.repo.progress(userId, { processed: ctx.processed });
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
          ? { page: page + 1, processed: ctx.processed, total: ctx.total, start: ctx.start.toISOString() }
          : null;
      await this.repo.progress(userId, { checkpoint, processed: ctx.processed, total: ctx.total, failed: ctx.failed });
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
        } else if (missing && (await this.repo.remove(ctx.account, row)))
          await rm(join(ctx.folder.path, String(row.remoteId), 'article.epub'), { force: true });
      }
      await this.repo.progress(userId, {});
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
    const file = previous?.digest === digest ? undefined : await this.convert(ctx, entry, title);
    await this.repo.store(ctx.account, previous, { remoteId: entry.id, title, digest }, state, ctx.start, file);
  }
  private async convert(ctx: SyncContext, entry: Entry, title: string) {
    const relPath = join(String(entry.id), 'article.epub'),
      folderPath = join(ctx.folder.path, String(entry.id)),
      absolutePath = join(ctx.folder.path, relPath);
    const bytes = await articleEpub('wallabag:' + ctx.account.libraryId + ':' + entry.id, title, entry.content || '', entry.url);
    await mkdir(folderPath, { recursive: true });
    const temp = absolutePath + '.' + randomUUID();
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, absolutePath);
    } finally {
      await rm(temp, { force: true });
    }
    const info = await stat(absolutePath, { bigint: true });
    return {
      absolutePath,
      folderPath,
      relPath,
      fileHash: await computeFileHash(absolutePath),
      libraryFolderId: ctx.folder.id,
      ino: info.ino,
      mtime: info.mtime,
      sizeBytes: bytes.length,
    };
  }
}
