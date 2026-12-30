import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  Permission,
  type VocabularyDictionary,
  type VocabularySettings,
  type VocabularyMeaning,
  type VocabularyEntry,
  type VocabularyProposal,
} from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { vocabularyEntries as e, vocabularySources as s } from '../../db/schema';
import { AuthService } from '../auth/auth.service';
import { VocabularyRepository, type Entry, type Access } from './vocabulary.repository';
import { VocabularyDictionaryService } from './vocabulary-dictionary.service';
import { VocabularyAiService, nextReset } from './vocabulary-ai.service';
import { meaningList, mirror, languageFromBook } from './vocabulary-meanings';
import { preferences, savePreferences } from './vocabulary-settings';
import { vocabularyKey } from './vocabulary.utils';
import type { VocabularyActionDto } from './dto/vocabulary-settings.dto';

const due = sql`${e.work} in ('new','fill','refresh','ai') and ${e.readyAt}<=now()`;
const byPriority = sql`case ${e.work} when 'new' then 0 when 'refresh' then 1 when 'fill' then 2 else 3 end`;
const active = (user: RequestUser | null) =>
  user &&
  user.active &&
  !user.permissions.includes(Permission.DemoRestricted) &&
  (user.isSuperuser || user.permissions.includes(Permission.Vocabulary));
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const dictionaryKey = (items: VocabularyDictionary[]) => hash(items.map((d) => [d.id, d.ready, d.error, d.revision]));
interface Batch {
  a: Access;
  p: VocabularySettings;
  all: VocabularyDictionary[];
  lease: string;
  localResults?: Map<string, string[] | null>;
}
export function selectMeanings(p: VocabularySettings, meanings: VocabularyMeaning[], index: number) {
  let mode = p.strategy;
  if (mode === 'off' || !meanings.length) return {};
  if (mode === 'all-context' || mode === 'context') {
    if (index >= 0 || meanings.length === 1) {
      const list = meanings.map((m, i) => ({ ...m, primary: i === Math.max(0, index) }));
      return { values: mode === 'context' ? list.filter((m) => m.primary) : list };
    }
    if (p.fallback === 'blank') return {};
    mode = p.fallback;
  }
  if (mode === 'review') return { suggested: meanings };
  return { values: mode === 'first' ? meanings.slice(0, 1) : meanings };
}
@Injectable()
export class VocabularyProcessingService {
  private readonly log = new Logger(VocabularyProcessingService.name);
  constructor(
    private readonly repo: VocabularyRepository,
    private readonly auth: AuthService,
    private readonly dictionaries: VocabularyDictionaryService,
    private readonly ai: VocabularyAiService,
  ) {}
  preferences(user: RequestUser) {
    return preferences(this.repo.db, user.id);
  }
  async savePreferences(user: RequestUser, settings: VocabularySettings) {
    return savePreferences(this.repo.db, await this.repo.access(user), settings);
  }
  async progress(user: RequestUser) {
    const a = await this.repo.access(user);
    const [counts] = await this.repo.db
      .select({
        olderBlanks: sql<number>`count(*) filter(where (${e.languageOrigin}='legacy' and ${e.language}='') or (${e.definitionOrigin}='legacy' and ${e.definition}=''))::int`,
        queued: sql<number>`count(*) filter(where ${e.work} in ('new','refresh','fill'))::int`,
        pending: sql<number>`count(*) filter(where ${e.work}='ai')::int`,
        failed: sql<number>`count(*) filter(where ${e.work}='failed')::int`,
        processed: sql<number>`count(*) filter(where ${e.work}='done')::int`,
        review: sql<number>`count(*) filter(where ${e.proposal} is not null)::int`,
        canceled: sql<number>`count(*) filter(where ${e.work}='canceled')::int`,
      })
      .from(e)
      .where(this.repo.where(a, {}));
    const settings = await preferences(this.repo.db, user.id);
    const { summary } = await this.ai.status(user.id, settings);
    return { ...counts, ai: summary, notices: await this.dictionaries.noticesFor(user.id, settings) };
  }
  async action(user: RequestUser, action: VocabularyActionDto['action']) {
    const a = await this.repo.access(user);
    const cancel = action === 'cancel',
      resume = action === 'resume';
    await this.repo.db
      .update(e)
      .set({
        work: cancel ? 'canceled' : resume ? 'ai' : 'fill',
        workId: null,
        readyAt: cancel ? null : sql`now()`,
        ...(!cancel ? { inputKey: null } : {}),
      })
      .where(
        and(
          this.repo.where(a, {}),
          cancel ? inArray(e.work, ['new', 'refresh', 'fill', 'ai']) : resume ? eq(e.work, 'ai') : inArray(e.work, ['failed', 'canceled']),
        ),
      );
    return this.progress(user);
  }
  private legacyComplete = false;
  @Cron('*/10 * * * * *', { waitForCompletion: true })
  async migrateLegacy() {
    if (this.legacyComplete) return;
    const result = await this.repo.db.execute(sql`with legacy as (
 select id,user_id from vocabulary_entries where definition_origin='legacy' and definition<>'' order by id limit 300 for update skip locked
 ) update vocabulary_entries as v set meanings=jsonb_build_array(jsonb_build_object('text',v.definition,'provider',v.provider,'primary',true)),definition_origin='protected'
 from legacy where v.id=legacy.id and v.user_id=legacy.user_id`);
    this.legacyComplete = result.rowCount === 0;
  }
  @Cron('*/3 * * * * *', { waitForCompletion: true })
  async run() {
    return this.processNext();
  }
  async processNext(readerId?: number) {
    const db = this.repo.db;
    const [first] = await db
      .select({ uid: e.userId })
      .from(e)
      .where(and(due, readerId ? eq(e.userId, readerId) : undefined))
      .orderBy(byPriority, e.readyAt)
      .limit(1);
    if (!first) return;
    const uid = first.uid;
    const user = await this.auth.findActingUser(uid);
    if (!user || !active(user)) {
      await db
        .update(e)
        .set({ work: 'canceled', readyAt: null, workId: null })
        .where(and(eq(e.userId, uid), due));
      return;
    }
    const a = await this.repo.access(user);
    const lease = randomUUID(),
      start = Date.now();
    const rows = await db.transaction(async (tx) => {
      const picked = await tx
        .select({ id: e.id })
        .from(e)
        .where(and(eq(e.userId, uid), due))
        .orderBy(byPriority, e.readyAt, e.id)
        .limit(25)
        .for('update', { skipLocked: true });
      if (!picked.length) return [];
      const scope = and(
        eq(e.userId, uid),
        inArray(
          e.id,
          picked.map((i) => i.id),
        ),
      );
      await tx
        .update(e)
        .set({ work: 'canceled', workId: null, readyAt: null })
        .where(and(scope, sql`(${e.archived} or not (${a.visible}))`));
      return tx
        .update(e)
        .set({ workId: lease, readyAt: sql`now()+interval '2 minutes'` })
        .where(and(scope, due))
        .returning();
    });
    if (!rows.length) return;
    const batch: Batch = { a, p: await preferences(db, uid), all: await this.dictionaries.list(uid), lease };
    if (batch.p.strategy !== 'off') {
      const enabled = batch.all.filter((d) => !batch.p.disabled.includes(d.id));
      try {
        batch.localResults = await this.dictionaries.localResults(
          uid,
          rows.map((r) => r.term),
          enabled,
        );
      } catch {
        this.log.warn(
          `[vocabulary.process] [fail] userId=${uid} durationMs=${Date.now() - start} errorClass=DictionaryError error="batch unavailable" - retrying individual lookups`,
        );
      }
    }
    const entries = await this.repo.hydrate(a, rows);
    this.log.log(`[vocabulary.process] [start] userId=${uid} count=${rows.length} - processing vocabulary`);
    let processed = 0,
      failed = 0;
    const order = ['new', 'refresh', 'fill', 'ai'];
    const sorted = rows.map((row, i) => ({ row, item: entries[i] })).sort((l, r) => order.indexOf(l.row.work!) - order.indexOf(r.row.work!));
    for (const { row, item } of sorted) {
      if (Date.now() - start > 65000) break;
      try {
        await this.process(batch, row, item);
        processed++;
      } catch {
        failed++;
        await db.update(e).set({ work: 'failed', workId: null, readyAt: null }).where(this.owned(batch, row));
        this.log.warn(
          `[vocabulary.process] [fail] userId=${uid} id=${row.id} durationMs=${Date.now() - start} errorClass=LookupError error="lookup failed" - retry available`,
        );
      }
    }
    await db
      .update(e)
      .set({ readyAt: sql`now()`, workId: null })
      .where(and(eq(e.userId, uid), eq(e.workId, lease)));
    this.log.log(
      `[vocabulary.process] [end] userId=${uid} durationMs=${Date.now() - start} processed=${processed} failed=${failed} - processing complete`,
    );
  }
  private owned({ a, lease }: Batch, row: Entry) {
    return and(a.visible, eq(e.archived, false), eq(e.id, row.id), eq(e.workId, lease), eq(e.revision, row.revision));
  }
  private async current(batch: Batch, row: Entry) {
    const uid = batch.a.uid,
      user = await this.auth.findActingUser(uid);
    if (!user || !active(user)) return false;
    const access = await this.repo.access(user);
    const [entry] = await this.repo.db
      .select({ id: e.id })
      .from(e)
      .where(this.owned({ ...batch, a: access }, row));
    return (
      !!entry &&
      hash(batch.p) === hash(await preferences(this.repo.db, uid)) &&
      dictionaryKey(batch.all) === dictionaryKey(await this.dictionaries.list(uid))
    );
  }
  private async process(batch: Batch, row: Entry, item: VocabularyEntry) {
    const { a, p, all } = batch;
    const sources = item.sources.filter((src) => src.present);
    const langs = [...new Set(sources.map((src) => languageFromBook(src.book?.language)).filter(Boolean))];
    const book = langs.length === 1 ? langs[0] : '';
    const manualLanguage = row.languageOrigin === 'manual' || (row.languageOrigin === 'legacy' && !!row.language);
    const keepLanguage =
      manualLanguage ||
      row.task === 'definitions' ||
      (!!row.task && !!row.language) ||
      (!!row.language && (p.refresh === 'missing' || (row.languageOrigin === 'book' && !book)));
    const language = keepLanguage ? row.language : book || p.defaultLanguage || row.language;
    const passage =
      p.context && p.aiPassages
        ? (sources
            .filter(
              (src) =>
                !src.contextCleared && (src.before?.trim() || src.after?.trim() || (src.selectedText?.trim() && src.selectedText !== src.word)),
            )
            .map((src) => [src.before?.slice(-1000), src.selectedText || src.word, src.after?.slice(0, 1000)].join(' '))[0] ?? '')
        : '';
    const inputs = this.dictionaries.enabled(p, all, language).map((d) => (d.revision ? d.id + ':' + d.revision : d.id));
    const key = hash([row.term, language, passage, p.strategy, p.fallback, p.combination, inputs]);
    const languageConflict = langs.length > 1 || !!(book && manualLanguage && row.language && row.language !== book);
    const proposal: VocabularyProposal = {};
    const patch: Partial<Entry> = {};
    if (languageConflict && row.inputKey !== key)
      proposal.conflict = 'Linked books or your chosen language disagree. Check the sources before updating the word.';
    if (!languageConflict && language !== row.language) {
      if (p.refresh === 'review' && row.language) proposal.language = language;
      else Object.assign(patch, { language, languageOrigin: book ? 'book' : 'default' });
    }
    const locked = row.definitionOrigin === 'manual' || (!!row.definition && row.definitionOrigin !== 'dictionary');
    const needsLookup =
      language &&
      !languageConflict &&
      row.task !== 'language' &&
      (!row.task || !row.definition || row.work === 'ai') &&
      !locked &&
      p.strategy !== 'off' &&
      (!row.definition || p.refresh !== 'missing' || row.work === 'ai') &&
      (row.inputKey !== key || row.work === 'ai');
    let waiting = false,
      failed = false;
    if (needsLookup) {
      const authorized = () => this.current(batch, row);
      const reuse = row.work === 'ai' && row.inputKey === key && p.fallback === 'all' && row.meanings.length > 1;
      const result = reuse
        ? { meanings: row.meanings, failed: false }
        : await this.dictionaries.lookup(a.uid, row.term, language, p, all, authorized, batch.localResults);
      failed = result.failed;
      const meanings = result.meanings;
      const choice =
        !row.approvalRequired && ['context', 'all-context'].includes(p.strategy)
          ? await this.ai.choose(a.uid, p, row.term, language, passage, meanings, authorized)
          : { index: -1, waiting: false };
      waiting = choice.waiting;
      const selected = selectMeanings(row.approvalRequired ? { ...p, strategy: 'review' } : p, meanings, choice.index);
      if (selected.suggested) proposal.meanings = selected.suggested;
      if (selected.values && (hash(selected.values) !== hash(meaningList(row)) || (choice.index >= 0 && row.primaryOrigin !== 'ai'))) {
        if (row.approvalRequired || proposal.language || (p.refresh === 'review' && row.definition)) proposal.meanings = selected.values;
        else Object.assign(patch, mirror(selected.values), { definitionOrigin: 'dictionary', primaryOrigin: choice.index >= 0 ? 'ai' : 'order' });
      }
    }
    if (patch.language && row.definition && !patch.definition) {
      if (locked) proposal.conflict = 'The linked book has a different language. Your saved definition has been kept.';
      if (proposal.meanings) proposal.language = patch.language;
      delete patch.language;
      delete patch.languageOrigin;
    }
    if (Object.keys(proposal).length) patch.proposal = proposal;
    else if (needsLookup && !failed && row.proposal) patch.proposal = null;
    if (needsLookup && !(await this.current(batch, row))) {
      await this.repo.db
        .update(e)
        .set({ workId: null, readyAt: sql`now()` })
        .where(this.owned(batch, row));
      return;
    }
    const changed = Object.keys(patch).length > 0;
    const [result] = await this.repo.db
      .update(e)
      .set({
        ...patch,
        ...(changed ? { revision: sql`${e.revision}+1`, updatedAt: sql`now()` } : {}),
        work: waiting ? 'ai' : failed ? 'failed' : 'done',
        task: failed || waiting ? row.task : null,
        workId: null,
        inputKey: failed ? null : row.task === 'language' ? row.inputKey : key,
        readyAt: waiting && p.resume ? nextReset(new Date()) : null,
      })
      .where(this.owned(batch, row))
      .returning();
    if (result && p.duplicates === 'link' && result.work === 'done' && !result.proposal) await this.link(batch, result, item);
  }
  private async link(batch: Batch, row: Entry, item: VocabularyEntry) {
    const { a } = batch;
    const [source] = item.sources;
    if (
      row.primaryOrigin !== 'ai' ||
      item.sources.length !== 1 ||
      !source.deviceId ||
      !source.present ||
      !row.language ||
      row.languageOrigin !== 'book' ||
      row.definitionOrigin !== 'dictionary' ||
      !row.definition ||
      row.notes ||
      row.tags.length ||
      row.favorite ||
      row.ignored.length ||
      source.word !== row.term
    )
      return;
    const db = this.repo.db;
    const matches = await db
      .select()
      .from(e)
      .where(
        and(
          a.visible,
          eq(e.archived, false),
          eq(e.searchForm, row.searchForm),
          eq(e.language, row.language),
          sql`${e.id}<>${row.id} and ${e.primaryOrigin} in ('manual','ai') and ${e.languageOrigin} in ('manual','book') and ${e.proposal} is null and not (${row.id}::uuid=any(${e.ignored})) and ${e.firstSeenAt}<=${row.firstSeenAt}
 and exists(select 1 from ${s} where ${s.userId}=${a.uid} and ${s.entryId}=${e.id} and ${s.deviceId}<>${source.deviceId} and ${s.present})`,
        ),
      )
      .limit(2);
    if (
      matches.length !== 1 ||
      vocabularyKey(row.definition) !== vocabularyKey(matches[0].definition) ||
      hash(meaningList(row)) !== hash(meaningList(matches[0]))
    )
      return;
    const target = matches[0];
    const settings = await preferences(db, a.uid);
    if (settings.duplicates !== 'link') return;
    await db.transaction(async (tx) => {
      const confirmed = await tx
        .select({ id: e.id })
        .from(e)
        .where(
          and(
            a.visible,
            eq(e.archived, false),
            sql`((${e.id}=${row.id} and ${e.revision}=${row.revision}) or (${e.id}=${target.id} and ${e.revision}=${target.revision}))`,
          ),
        )
        .orderBy(e.id)
        .for('update');
      if (confirmed.length !== 2) return;
      const moved = await tx
        .update(s)
        .set({ entryId: target.id })
        .where(and(eq(s.userId, a.uid), eq(s.id, source.id), eq(s.entryId, row.id)))
        .returning({ id: s.id });
      if (!moved.length) return;
      await tx
        .update(e)
        .set({ archived: sql`${e.id}=${row.id}`, updatedAt: sql`now()`, revision: sql`${e.revision}+1` })
        .where(and(eq(e.userId, a.uid), inArray(e.id, [row.id, target.id])));
    });
    this.repo.changed(a.uid);
  }
}
