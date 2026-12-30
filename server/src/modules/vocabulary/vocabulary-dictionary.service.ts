import { Cron } from '@nestjs/schedule';
import { Injectable, Inject, ForbiddenException, BadRequestException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { and, eq, isNull, or, sql, inArray } from 'drizzle-orm';
import { mkdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { FastifyRequest } from 'fastify';
import { Permission, type VocabularyDictionary, type VocabularyMeaning, type VocabularySettings } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { storageConfig } from '../../config/config';
import { userPreferences as prefs, vocabularyDictionaries as d, vocabularyHeadwords as h } from '../../db/schema';
import { VocabularyRepository } from './vocabulary.repository';
import { AuthService } from '../auth/auth.service';
import { queueExisting } from './vocabulary-settings';
import { vocabularyKey } from './vocabulary.utils';
import { dictionaryRows, synonymRows, receiveDictionary, plain } from './stardict';
import { mirror } from './vocabulary-meanings';

const remote: VocabularyDictionary[] = [
  { id: 'free', scope: 'online', name: 'Free Dictionary API', language: 'en', words: 0, version: '2', ready: true },
  { id: 'wiktionary', scope: 'online', name: 'Wiktionary', language: '*', words: 0, version: '1', ready: true },
];
const visible = (uid: number) => or(eq(d.userId, uid), isNull(d.userId));
const objects = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((i) => i && typeof i === 'object') : []);
export async function onlineMeanings(id: string, word: string, language: string) {
  const free = id === 'free';
  const url =
    (free ? 'https://api.dictionaryapi.dev/api/v2/entries/en/' : 'https://en.wiktionary.org/api/rest_v1/page/definition/') + encodeURIComponent(word);
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
    headers: { 'User-Agent': 'BookOrbit vocabulary lookup (https://github.com/emailnjv/bookorbit)' },
  });
  if (res.status === 404) return [];
  if (!res.ok || !res.body) throw new ServiceUnavailableException('Dictionary unavailable');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of res.body) {
    if ((bytes += chunk.length) > 2_000_000) throw new BadRequestException('Oversize dictionary response');
    chunks.push(Buffer.from(chunk));
  }
  const data: unknown = JSON.parse(Buffer.concat(chunks).toString());
  const wiki = 'https://en.wiktionary.org/wiki/';
  const license = free ? '3.0' : '4.0';
  const provider =
    (free ? 'Free Dictionary API via ' : '') +
    'Wiktionary contributors, ' +
    wiki +
    encodeURIComponent(word) +
    ' · CC BY-SA ' +
    license +
    ' https://creativecommons.org/licenses/by-sa/' +
    license +
    '/';
  const sections = free
    ? objects(data).flatMap((entry) => {
        if (
          (entry.license as { name?: string })?.name !== 'CC BY-SA 3.0' ||
          !Array.isArray(entry.sourceUrls) ||
          !entry.sourceUrls.includes(wiki + word)
        )
          return [];
        return objects(entry.meanings);
      })
    : objects((data as Record<string, unknown>)?.[language]);
  return sections.flatMap((section) =>
    objects(section.definitions).flatMap((def) => {
      if (typeof def.definition !== 'string') return [];
      const text = free ? def.definition.trim() : plain(def.definition);
      const partOfSpeech = typeof section.partOfSpeech === 'string' ? section.partOfSpeech.slice(0, 120) : '';
      return text && text.length <= 5000 ? [{ text, provider, partOfSpeech }] : [];
    }),
  );
}
@Injectable()
export class VocabularyDictionaryService {
  private readonly log = new Logger(VocabularyDictionaryService.name);
  constructor(
    private readonly repo: VocabularyRepository,
    private readonly auth: AuthService,
    @Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>,
  ) {}
  async list(userId: number): Promise<VocabularyDictionary[]> {
    const locals = await this.repo.db.select().from(d).where(visible(userId)).orderBy(d.createdAt, d.id).limit(126);
    return [
      ...locals.map(({ id, userId, name, language, version, words, ready, indexingError }) => ({
        id,
        error: indexingError,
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
  async install(user: RequestUser, shared: boolean, language: string, req: FastifyRequest) {
    this.check(user, shared);
    const userId = user.id;
    const scope = shared ? isNull(d.userId) : eq(d.userId, userId);
    const [count] = await this.repo.db
      .select({ n: sql<number>`count(*)::int` })
      .from(d)
      .where(scope);
    if (count.n >= 63) throw new BadRequestException('Remove a dictionary before adding more');
    const id = randomUUID(),
      dir = this.directory(id),
      started = Date.now();
    this.log.log(`[vocabulary.dictionary] [start] userId=${userId} id=${id} shared=${shared} - indexing dictionary`);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    try {
      const meta = await receiveDictionary(req, dir);
      const { name, version, words, synonyms, format, width } = meta;
      await this.repo.db.insert(d).values({
        id,
        userId: shared ? null : userId,
        name,
        language: language.toLowerCase(),
        version,
        words,
        metadata: { synonyms, format, width },
      });
      this.log.log(`[vocabulary.dictionary] [end] userId=${userId} id=${id} durationMs=${Date.now() - started} words=${words} - dictionary queued`);
      return { id };
    } catch (err) {
      await this.repo.db.delete(d).where(and(eq(d.id, id), scope));
      await rm(dir, { recursive: true, force: true });
      this.log.warn(
        `[vocabulary.dictionary] [fail] userId=${userId} id=${id} durationMs=${Date.now() - started} errorClass=ImportError error="indexing failed" - dictionary removed`,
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
          sql`not ${d.ready} and ${d.indexingError} is null and ${d.metadata} is not null and (${d.leaseUntil} is null or ${d.leaseUntil}<now())`,
        )
        .orderBy(d.createdAt)
        .limit(1)
        .for('update', { skipLocked: true });
      if (!pending) return;
      await tx
        .update(d)
        .set({ leaseUntil: sql`now()+interval '30 minutes'` })
        .where(eq(d.id, pending.id));
      return pending;
    });
    if (!row?.metadata) return;
    const { userId, id, name, version, words } = row;
    const meta = { ...row.metadata, words, name, version },
      synonyms = meta.synonyms;
    const dir = this.directory(id),
      started = Date.now();
    const scope = and(eq(d.id, id), userId === null ? isNull(d.userId) : eq(d.userId, userId));
    this.log.log(`[vocabulary.index] [start] id=${id} words=${words} - indexing dictionary`);
    try {
      const batch: (typeof h.$inferInsert)[] = [];
      for await (const row of dictionaryRows(dir, meta)) {
        batch.push({ ...row, dictionaryId: id });
        if (batch.length === 300) await this.repo.db.insert(h).values(batch.splice(0)).onConflictDoNothing();
      }
      if (batch.length) await this.repo.db.insert(h).values(batch).onConflictDoNothing();
      const aliases: { source: number; ordinal: number; word: string }[] = [];
      const flush = async () => {
        const records = JSON.stringify(aliases.splice(0));
        await this.repo.db.execute(sql`insert into ${h} (dictionary_id,ordinal,word,senses)
 select ${id},x.ordinal,x.word,z.senses from jsonb_to_recordset(${records}::jsonb) as x(source integer,ordinal integer,word text)
 join vocabulary_headwords z on z.dictionary_id=${id} and z.ordinal=x.source on conflict do nothing`);
      };
      for await (const row of synonymRows(dir, synonyms, words)) {
        aliases.push(row);
        if (aliases.length === 500) await flush();
      }
      if (aliases.length) await flush();

      await this.repo.db.update(d).set({ ready: true, leaseUntil: null }).where(scope);
      this.log.log(`[vocabulary.index] [end] id=${id} durationMs=${Date.now() - started} words=${words} - dictionary ready`);
    } catch (err) {
      await this.repo.db
        .update(d)
        .set({
          indexingError:
            err instanceof BadRequestException
              ? 'Invalid StarDict records or unsupported format'
              : 'Indexing failed. Remove the dictionary and retry.',
          leaseUntil: null,
        })
        .where(scope);
      this.log.warn(
        `[vocabulary.index] [fail] id=${id} durationMs=${Date.now() - started} errorClass=DictionaryError error="indexing failed" - dictionary unavailable`,
      );
      return;
    }
    await this.queueReaders(userId);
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
    const map = new Map<string, string[]>();
    if (!ids.length || !terms.length) return map;
    const words = [...new Set(terms.map(vocabularyKey))];
    const records = await this.repo.db
      .select({ word: h.word, id: h.dictionaryId, senses: h.senses })
      .from(h)
      .innerJoin(d, eq(d.id, h.dictionaryId))
      .where(and(visible(uid), eq(d.ready, true), inArray(h.dictionaryId, ids), inArray(h.word, words)))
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
    localResults?: Map<string, string[]>,
  ) {
    const lang = language.toLowerCase().split('-')[0],
      word = vocabularyKey(term);
    if (!lang || !word || word === '.' || word === '..') return { meanings: [], failed: false, available: false };
    const enabled = this.enabled(settings, all, lang);
    if (settings.combination === 'local') enabled.sort((a, b) => Number(a.scope === 'online') - Number(b.scope === 'online'));
    const localData = localResults ?? (await this.localResults(uid, [term], enabled));
    const results = new Map<string, VocabularyMeaning>();
    const brokenLocal = all.some((d) => d.error && !settings.disabled.includes(d.id) && d.language.split('-')[0] === lang);
    let failed = brokenLocal,
      local = false;
    for (const source of enabled) {
      if (settings.combination === 'first' && results.size) break;
      if (settings.combination === 'local' && (local || brokenLocal) && source.scope === 'online') break;
      let rows: { text: string; provider: string; partOfSpeech?: string }[];
      if (source.scope === 'online') {
        if (authorized && !(await authorized())) throw new ForbiddenException('Lookup canceled');
        try {
          rows = await onlineMeanings(source.id, word, lang);
        } catch {
          failed = true;
          continue;
        }
      } else {
        rows = (localData.get(source.id + ':' + word) ?? []).map((text) => ({ text, provider: source.name + ' · StarDict ' + source.version }));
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
    return { meanings, failed, available: enabled.length > 0 };
  }
}
