import { Cron } from '@nestjs/schedule';
import { Injectable, Inject, ForbiddenException, BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { and, eq, isNull, or, sql, inArray } from 'drizzle-orm';
import { mkdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { FastifyRequest } from 'fastify';
import {
  Permission,
  vocabularyCatalog,
  type DictionaryProgress,
  type VocabularyLookup,
  type VocabularyDictionaryNotice,
  type VocabularyDictionary,
  type VocabularyMeaning,
  type VocabularySettings,
} from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { storageConfig } from '../../config/config';
import { userPreferences as prefs, vocabularyDictionaries as d, vocabularyHeadwords as h } from '../../db/schema';
import { VocabularyRepository } from './vocabulary.repository';
import { AuthService } from '../auth/auth.service';
import { preferences, queueExisting } from './vocabulary-settings';
import { vocabularyKey } from './vocabulary.utils';
import { receiveDictionary } from './stardict-archive';
import { indexedSenses } from './stardict-index';
import { checkDownload, dictionaryUrl } from './dictionary-download';
import { prepareDictionary, dictionaryFailure } from './dictionary-install';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import type { RemoteDictionaryDto } from './dto/vocabulary-settings.dto';
import { OnlineDictionaries } from './online-dictionaries';
import { mirror } from './vocabulary-meanings';

const remote: VocabularyDictionary[] = [
  { id: 'free', scope: 'online', name: 'Free Dictionary API', language: 'en', words: 0, version: '2', ready: true },
  { id: 'wiktionary', scope: 'online', name: 'Wiktionary', language: '*', words: 0, version: '1', ready: true },
];
const visible = (uid: number) => or(eq(d.userId, uid), isNull(d.userId));
@Injectable()
export class VocabularyDictionaryService {
  private readonly online: OnlineDictionaries;
  private readonly log = new Logger(VocabularyDictionaryService.name);
  constructor(
    private readonly repo: VocabularyRepository,
    private readonly auth: AuthService,
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
  ) {
    this.online = new OnlineDictionaries(storage.appDataPath);
  }
  async noticesFor(uid: number, settings?: VocabularySettings) {
    if (!this.online.hasIssues()) return [];
    return this.online.notices(settings ?? (await preferences(this.repo.db, uid)));
  }
  async list(userId: number): Promise<VocabularyDictionary[]> {
    const locals = await this.repo.db.select().from(d).where(visible(userId)).orderBy(d.createdAt, d.id).limit(126);
    return [
      ...locals.map(({ id, userId, name, language, version, words, ready, indexingError, metadata }) => ({
        id,
        error: indexingError,
        aliases: metadata?.synonyms,
        progress: metadata?.progress,
        edition: metadata?.edition,
        revision: metadata?.revision,
        catalogId: vocabularyCatalog.find((item) => item.url === metadata?.source)?.id,
        checkedAt: metadata?.checkedAt,
        checkError: metadata?.checkError,
        updateAvailable: metadata?.updateAvailable,
        updateError: metadata?.updateError,
        scope: userId === null ? ('shared' as const) : ('personal' as const),
        name,
        language,
        version,
        words,
        ready,
      })),
      ...remote,
    ];
  }
  private directory(id: string) {
    return join(this.storage.appDataPath, 'vocabulary', id);
  }
  private check(user: RequestUser, shared: boolean) {
    if (shared && !user.isSuperuser && !user.permissions.includes(Permission.ManageAppSettings))
      throw new ForbiddenException('Shared dictionaries require app settings access');
  }
  async remote(user: RequestUser, shared: boolean, dto: RemoteDictionaryDto) {
    this.check(user, shared);
    if (Boolean(dto.updateId) === Boolean(dto.url)) throw new BadRequestException('Supply a download URL or an installed dictionary ID.');
    if (dto.url) return this.queue(user, shared, dto.language, dictionaryUrl(dto.url));
    const scope = and(
      eq(d.id, dto.updateId!),
      shared ? isNull(d.userId) : eq(d.userId, user.id),
      eq(d.ready, true),
      sql`${d.metadata}->>'source' is not null and ${d.metadata}->>'progress' is null`,
    );
    const [updated] = await this.repo.db
      .update(d)
      .set({
        metadata: sql`(${d.metadata}-'updateError') || ${JSON.stringify({ staging: randomUUID(), progress: { phase: 'Queued' } })}::jsonb`,
      })
      .where(scope)
      .returning({ id: d.id });
    if (!updated) throw new NotFoundException('Dictionary unavailable or already updating');
    return updated;
  }
  async install(user: RequestUser, shared: boolean, language: string, req: FastifyRequest) {
    this.check(user, shared);
    return this.queue(user, shared, language, req);
  }
  private async queue(user: RequestUser, shared: boolean, language: string, input: string | FastifyRequest) {
    const userId = user.id;
    const scope = shared ? isNull(d.userId) : eq(d.userId, userId);
    const id = randomUUID(),
      dir = this.directory(id),
      started = Date.now();
    this.log.log(`[vocabulary.dictionary] [start] userId=${userId} id=${id} shared=${shared} - importing dictionary`);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    try {
      const source = typeof input === 'string' ? input : undefined;
      const info = typeof input === 'string' ? null : await receiveDictionary(input, dir);
      const catalog = vocabularyCatalog.find((item) => item.url === source);
      if (catalog && catalog.language !== language.toLowerCase().split('-')[0])
        throw new BadRequestException('Use the catalog language for this dictionary.');
      const name = info?.name ?? (catalog ? 'reader.dict ' + catalog.name : source ? new URL(source).hostname : 'StarDict ZIP');
      const words = info?.words ?? 0;
      await this.repo.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(421729,${shared ? 0 : userId})`);
        const existing = await tx
          .select({ source: sql<string>`${d.metadata}->>'source'` })
          .from(d)
          .where(scope)
          .limit(63);
        if (existing.length >= 63) throw new BadRequestException('Remove a dictionary before adding more');
        if (source && existing.some((row) => row.source === source))
          throw new BadRequestException('This download is already listed. Update it or remove it before retrying.');
        await tx.insert(d).values({
          id,
          userId: shared ? null : userId,
          name,
          language: language.toLowerCase(),
          version: info?.version ?? '',
          words,
          metadata: {
            format: info?.format ?? '',
            width: info?.width ?? 32,
            synonyms: info?.synonyms ?? 0,
            edition: info?.edition,
            archive: !info && !source,
            source,
            staging: info ? undefined : randomUUID(),
            progress: { phase: 'Queued' },
          },
        });
      });
      this.log.log(`[vocabulary.dictionary] [end] userId=${userId} id=${id} durationMs=${Date.now() - started} words=${words} - dictionary queued`);
      return { id };
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      this.log.warn(
        `[vocabulary.dictionary] [fail] userId=${userId} id=${id} durationMs=${Date.now() - started} errorClass=ImportError error="import failed" - dictionary removed`,
      );
      throw err;
    }
  }
  @Cron('*/5 * * * * *', { waitForCompletion: true })
  async indexNext() {
    const row = await this.repo.db.transaction(async (tx) => {
      const [pending] = await tx
        .select()
        .from(d)
        .where(
          sql`(not ${d.ready} or ${d.metadata}->>'progress' is not null) and ${d.indexingError} is null and ${d.metadata} is not null and (${d.leaseUntil} is null or ${d.leaseUntil}<now())`,
        )
        .orderBy(d.createdAt)
        .limit(1)
        .for('update', { skipLocked: true });
      if (!pending) return;
      await tx
        .update(d)
        .set({ leaseUntil: sql`now()+interval '10 minutes'` })
        .where(eq(d.id, pending.id));
      return pending;
    });
    if (!row?.metadata) return;
    const { userId, id, metadata } = row,
      dir = this.directory(id),
      started = Date.now();
    const scope = and(eq(d.id, id), userId === null ? isNull(d.userId) : eq(d.userId, userId));
    const report = async (progress: DictionaryProgress) => {
      const updated = await this.repo.db
        .update(d)
        .set({ metadata: { ...metadata, progress }, leaseUntil: sql`now()+interval '10 minutes'` })
        .where(scope)
        .returning({ id: d.id });
      if (!updated.length) throw new NotFoundException('Dictionary removed.');
    };
    this.log.log(`[vocabulary.index] [start] id=${id} words=${row.words} - indexing dictionary`);
    try {
      const data = await prepareDictionary(dir, row, metadata, report);
      const updated = await this.repo.db
        .update(d)
        .set({ ...data, ready: true, leaseUntil: null })
        .where(scope)
        .returning({ id: d.id });
      if (!updated.length) return;
      this.log.log(
        `[vocabulary.index] [end] id=${id} durationMs=${Date.now() - started} words=${data.words} aliases=${data.metadata.synonyms} - dictionary ready`,
      );
    } catch (err) {
      const failure = dictionaryFailure(err);
      await this.repo.db
        .update(d)
        .set({
          indexingError: row.ready ? null : failure,
          metadata: { ...metadata, progress: undefined, staging: undefined, updateError: row.ready ? failure : undefined },
          leaseUntil: null,
        })
        .where(scope);
      this.log.warn(
        `[vocabulary.index] [fail] id=${id} durationMs=${Date.now() - started} errorClass=DictionaryError error="${sanitizeLogValue(failure)}" - installation failed`,
      );
      if (metadata.staging) await rm(join(dir, metadata.staging), { recursive: true, force: true });
      return;
    }
    if (metadata.archive) await rm(join(dir, 'archive.zip'), { force: true });
    if (row.ready && metadata.revision && metadata.revision !== '.') await rm(join(dir, metadata.revision), { recursive: true, force: true });
    await this.queueReaders(userId);
  }
  @Cron('15 */10 * * * *', { waitForCompletion: true })
  async checkUpdates() {
    const due = await this.repo.db
      .select({ id: d.id, metadata: d.metadata })
      .from(d)
      .where(
        sql`${d.ready} and ${d.metadata}->>'source' is not null and ${d.metadata}->>'progress' is null and (${d.metadata}->>'checkedAt')::timestamptz<now()-interval '24 hours'`,
      )
      .orderBy(sql`${d.metadata}->>'checkedAt'`)
      .limit(12);
    for (const { id, metadata } of due) {
      if (!metadata?.source) continue;
      const started = Date.now();
      const change: { checkedAt: string; updateAvailable?: boolean; checkError?: string } = { checkedAt: new Date().toISOString() };
      this.log.log(`[vocabulary.check_dictionary] [start] id=${id} - checking for updates`);
      try {
        change.updateAvailable = await checkDownload(metadata.source, metadata.validator);
        this.log.log(
          `[vocabulary.check_dictionary] [end] id=${id} durationMs=${Date.now() - started} available=${change.updateAvailable} - dictionary checked`,
        );
      } catch (e) {
        change.checkError = dictionaryFailure(e);
        this.log.warn(
          `[vocabulary.check_dictionary] [fail] id=${id} durationMs=${Date.now() - started} errorClass=DownloadError error="${sanitizeLogValue(change.checkError)}" - update check failed`,
        );
      }
      await this.repo.db
        .update(d)
        .set({ metadata: sql`(${d.metadata}-'checkError') || ${JSON.stringify(change)}::jsonb` })
        .where(and(eq(d.id, id), sql`${d.metadata}->>'revision'=${metadata.revision} and ${d.metadata}->>'progress' is null`));
    }
  }
  private async queueReaders(owner: number | null) {
    let cursor = 0;
    for (;;) {
      const readers = await this.repo.db
        .select({ uid: prefs.userId })
        .from(prefs)
        .where(
          and(
            eq(prefs.category, 'vocabulary'),
            owner === null ? undefined : eq(prefs.userId, owner),
            sql`${prefs.userId}>${cursor} and ${prefs.data}->>'autoExisting'='true'`,
          ),
        )
        .orderBy(prefs.userId)
        .limit(50);
      for (const { uid } of readers) {
        const user = await this.auth.findActingUser(uid);
        if (user && !user.permissions.includes(Permission.DemoRestricted) && (user.isSuperuser || user.permissions.includes(Permission.Vocabulary)))
          await queueExisting(this.repo.db, await this.repo.access(user));
        cursor = uid;
      }
      if (readers.length < 50) break;
    }
  }
  async remove(user: RequestUser, id: string, shared: boolean) {
    this.check(user, shared);
    const rows = await this.repo.db
      .delete(d)
      .where(and(eq(d.id, id), shared ? isNull(d.userId) : eq(d.userId, user.id)))
      .returning({ id: d.id });
    if (!rows.length) throw new NotFoundException('Dictionary unavailable');
    await rm(this.directory(id), { recursive: true, force: true });
    return { removed: true };
  }
  enabled(settings: VocabularySettings, all: VocabularyDictionary[], language: string) {
    const rank = (id: string) => (settings.order.includes(id) ? settings.order.indexOf(id) : 999);
    return all
      .filter((s) => s.ready && !settings.disabled.includes(s.id) && (s.language === '*' || s.language.split('-')[0] === language.split('-')[0]))
      .sort((a, b) => rank(a.id) - rank(b.id));
  }
  async localResults(uid: number, terms: string[], sources: VocabularyDictionary[]) {
    const ids = sources.filter((d) => d.scope !== 'online' && d.ready).map((d) => d.id);
    const map = new Map<string, string[] | null>();
    if (!ids.length || !terms.length) return map;
    const words = [...new Set(terms.map(vocabularyKey))];
    const locals = await this.repo.db
      .select({ id: d.id, metadata: d.metadata })
      .from(d)
      .where(and(visible(uid), eq(d.ready, true), inArray(d.id, ids)));
    const legacy: string[] = [];
    for (const { id, metadata } of locals) {
      if (!metadata?.revision) {
        legacy.push(id);
        continue;
      }
      try {
        const matches = await indexedSenses(join(this.directory(id), metadata.revision), metadata.format, words);
        for (const [word, senses] of matches) map.set(id + ':' + word, senses);
      } catch (e) {
        if (words.length > 1) throw e;
        map.set(id + ':' + words[0], null);
      }
    }
    if (!legacy.length) return map;
    const records = await this.repo.db
      .select({ word: h.word, id: h.dictionaryId, senses: h.senses })
      .from(h)
      .innerJoin(d, eq(d.id, h.dictionaryId))
      .where(and(visible(uid), eq(d.ready, true), inArray(h.dictionaryId, legacy), inArray(h.word, words)))
      .orderBy(h.ordinal)
      .limit(4097);
    if (records.length > 4096) throw new BadRequestException('Too many dictionary records. Limit the enabled sources.');
    for (const record of records) {
      const key = record.id + ':' + record.word;
      const current = map.get(key) ?? [];
      current.push(...record.senses);
      map.set(key, current);
    }
    return map;
  }
  async lookup(
    uid: number,
    term: string,
    language: string,
    settings: VocabularySettings,
    all: VocabularyDictionary[],
    authorized?: () => Promise<boolean>,
    localResults?: Map<string, string[] | null>,
  ): Promise<VocabularyLookup> {
    const lang = language.toLowerCase().split('-')[0],
      word = vocabularyKey(term);
    if (!lang || !word || word === '.' || word === '..') return { meanings: [], failed: false, available: false, notices: [] };
    const enabled = this.enabled(settings, all, lang);
    if (settings.combination === 'local') enabled.sort((a, b) => Number(a.scope === 'online') - Number(b.scope === 'online'));
    const localData = localResults ?? (await this.localResults(uid, [term], enabled));
    const results = new Map<string, VocabularyMeaning>();
    const notices: VocabularyDictionaryNotice[] = all
      .filter((d) => (d.error || localData.get(d.id + ':' + word) === null) && !settings.disabled.includes(d.id) && d.language.split('-')[0] === lang)
      .map((d) => ({ source: d.name, reason: 'index' }));
    const brokenLocal = notices.length > 0;
    let local = false;
    for (const source of enabled) {
      if (settings.combination === 'first' && results.size) break;
      if (settings.combination === 'local' && (local || brokenLocal) && source.scope === 'online') break;
      let rows: { text: string; provider: string; partOfSpeech?: string }[];
      if (source.scope === 'online') {
        if (authorized && !(await authorized())) throw new ForbiddenException('Lookup canceled');
        const result = await this.online.lookup(source, word, lang);
        if (result.notice) notices.push(result.notice);
        rows = result.rows;
      } else {
        rows = (localData.get(source.id + ':' + word) ?? []).map((text) => ({
          text,
          provider: source.name + ' · StarDict ' + source.version + (source.edition ? ' · ' + source.edition : ''),
        }));
        if (rows.length) local = true;
      }
      for (const row of rows) {
        const key = JSON.stringify([vocabularyKey(row.text), row.partOfSpeech?.toLowerCase() ?? '']);
        const prior = results.get(key);
        if (!prior) results.set(key, { ...row, primary: results.size === 0 });
        else if (!prior.provider.split('\n').includes(row.provider)) prior.provider += '\n' + row.provider;
        if (results.size > 256 || (prior?.provider.length ?? 0) > 3000)
          throw new BadRequestException('Too many meanings or sources. Limit the enabled dictionaries.');
      }
    }
    const { meanings } = mirror([...results.values()]);
    return { meanings, failed: !meanings.length && notices.length > 0, available: enabled.length > 0 || brokenLocal, notices };
  }
}
