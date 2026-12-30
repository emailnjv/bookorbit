import { preferences, sharing } from './vocabulary-settings';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, PayloadTooLargeException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  type VocabularyImportStart,
  type VocabularyBatch,
  type VocabularyComplete,
  type VocabularyReceipt,
  type VocabularySnapshot,
} from '@bookorbit/types';
import { VocabularyRepository } from './vocabulary.repository';
import type * as schema from '../../db/schema';
import { vocabularyEntries as entries, vocabularySources as sources, vocabularyDevices as devices, vocabularyImports as runs } from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { requireVocabularySync, vocabularyKey } from './vocabulary.utils';
type Database = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Device = { deviceId: string };
type Start = Device & VocabularyImportStart;
type Batch = Device & VocabularyBatch;
type Finish = Device & VocabularyComplete;
const limits = { maxRows: 100, maxBytes: 262144 };
function access(user: RequestUser, deviceId: string) {
  requireVocabularySync(user);
  return and(eq(devices.userId, user.id), eq(devices.deviceId, deviceId));
}
function receipt(run: typeof runs.$inferSelect): VocabularyReceipt {
  return {
    generation: run.generation,
    sequence: run.sequence,
    inserted: run.inserted,
    updated: run.updated,
    missing: run.missing,
    complete: !!run.completedAt,
    ...limits,
  };
}
@Injectable()
export class VocabularyImportService {
  private readonly logger = new Logger(VocabularyImportService.name);
  constructor(private readonly repo: VocabularyRepository) {}
  async policy(user: RequestUser, deviceId: string) {
    access(user, deviceId);
    const { titles, dates, context, counters, policyVersion } = await preferences(this.repo.db, user.id);
    return { titles, dates, context, counters, policyVersion };
  }
  async start(user: RequestUser, input: Start) {
    const { deviceId, runId, context, counters } = input;
    const where = access(user, deviceId);
    return this.repo.db.transaction(async (tx) => {
      await tx.insert(devices).values({ userId: user.id, deviceId, blocked: true }).onConflictDoNothing();
      const [device] = await tx.select().from(devices).where(where).for('update');
      const policy = await preferences(tx, user.id);
      const { titles = true, dates = true, policyVersion = policy.policyVersion } = input;
      const allowed = { context, counters, titles, dates };
      if (policyVersion !== policy.policyVersion || sharing.some((key) => allowed[key] && !policy[key]))
        throw new ConflictException('Update vocabulary sharing preferences on the device');
      const [prior] = await tx
        .select()
        .from(runs)
        .where(and(eq(runs.userId, user.id), eq(runs.deviceId, deviceId), eq(runs.runId, runId)));
      if (prior) {
        if (
          prior.generation !== device.generation ||
          prior.policyVersion !== policyVersion ||
          sharing.some((key) => prior[key] !== allowed[key]) ||
          device.blocked
        )
          throw new ConflictException('Superseded vocabulary import');
        return receipt(prior);
      }
      if (device.blocked && !input.consent) throw new ForbiddenException('Confirm vocabulary import on this device');
      const [run] = await tx.insert(runs).values({ userId: user.id, deviceId, runId, context, counters, titles, dates, policyVersion }).returning();
      await tx.update(devices).set({ generation: run.generation, blocked: false }).where(where);
      this.logger.log(
        `[vocabulary.import] [start] userId=${user.id} generation=${run.generation} context=${context} counters=${counters} - vocabulary import started`,
      );
      return receipt(run);
    });
  }
  private async active(tx: Tx, user: RequestUser, deviceId: string, generation: number) {
    const [device] = await tx.select().from(devices).where(access(user, deviceId)).for('update');
    if (!device || device.blocked || device.generation !== generation) throw new ConflictException('Superseded vocabulary import');
    const [run] = await tx
      .select()
      .from(runs)
      .where(and(eq(runs.generation, generation), eq(runs.deviceId, deviceId), eq(runs.userId, user.id)));
    if (!run || Date.now() - Date.parse(run.startedAt) > 86400000) throw new ConflictException('Expired vocabulary import');
    const policy = await preferences(tx, user.id);
    if (run.policyVersion !== policy.policyVersion || sharing.some((key) => run[key] && !policy[key]))
      throw new ConflictException('Vocabulary sharing preferences changed');
    return run;
  }
  async batch(user: RequestUser, generation: number, input: Batch) {
    const { deviceId, sequence, rows = [], missing = [] } = input;
    const payload = JSON.stringify({
      sequence,
      rows: rows.map((r) => [r.word, r.sourceTitle, r.before, r.after, r.selectedText, r.reportedAt, r.counter]),
      missing,
    });
    if (Buffer.byteLength(JSON.stringify(input)) > limits.maxBytes) throw new PayloadTooLargeException('Vocabulary batch too large');
    const words = rows.map((r) => r.word);
    const size = words.length + missing.length;
    if (!size || size > limits.maxRows || new Set([...words, ...missing]).size !== size || payload.includes('\\u0000'))
      throw new BadRequestException('Invalid or duplicate vocabulary rows');
    const digest = createHash('sha256').update(payload).digest('hex');
    const result = await this.repo.db.transaction(async (tx) => {
      const run = await this.active(tx, user, deviceId, generation);
      if (sequence === run.sequence && digest === run.digest) return receipt(run);
      if (run.completedAt || sequence !== run.sequence + 1) throw new ConflictException('Unexpected vocabulary batch');
      const scope = and(eq(sources.userId, user.id), eq(sources.deviceId, deviceId));
      if (missing.length)
        await tx
          .update(sources)
          .set({ missingRun: generation })
          .where(and(scope, inArray(sources.word, missing)));
      const counts = rows.length ? await this.upsert(tx, run, rows) : { inserted: 0, updated: 0 };
      const [next] = await tx
        .update(runs)
        .set({ sequence, digest, inserted: run.inserted + counts.inserted, updated: run.updated + counts.updated })
        .where(and(eq(runs.userId, user.id), eq(runs.generation, generation)))
        .returning();
      return receipt(next);
    });
    if (rows.length) this.repo.changed(user.id);
    return result;
  }
  private async upsert(tx: Tx, run: typeof runs.$inferSelect, rows: VocabularySnapshot[]) {
    const { userId, deviceId } = run;
    const existing = await tx
      .select({ word: sources.word, entryId: sources.entryId })
      .from(sources)
      .where(
        and(
          eq(sources.userId, userId),
          eq(sources.deviceId, deviceId),
          inArray(
            sources.word,
            rows.map((r) => r.word),
          ),
        ),
      )
      .for('update');
    const byWord = new Map(existing.map((s) => [s.word, s.entryId]));
    const settings = await preferences(tx, userId);
    const added = rows
      .filter((r) => !byWord.has(r.word))
      .map((r) => ({
        userId,
        id: randomUUID(),
        term: r.word,
        language: settings.defaultLanguage,
        languageOrigin: settings.defaultLanguage ? 'default' : 'unset',
        definitionOrigin: 'unset',
        work: 'new' as const,
        readyAt: new Date().toISOString(),
        searchForm: vocabularyKey(r.word),
      }));
    if (added.length) await tx.insert(entries).values(added);
    for (const a of added) byWord.set(a.term, a.id);
    const values = rows.map((r, i) => {
      if (
        (!run.titles && r.sourceTitle !== undefined) ||
        (!run.dates && r.reportedAt !== undefined) ||
        (!run.context && (r.before !== undefined || r.after !== undefined || r.selectedText !== undefined)) ||
        (!run.counters && r.counter !== undefined)
      )
        throw new BadRequestException(`Unapproved fields at row ${i + 1}`);
      return {
        userId,
        deviceId,
        entryId: byWord.get(r.word)!,
        word: r.word,
        sourceTitle: r.sourceTitle,
        reportedAt: r.reportedAt === undefined ? null : new Date(r.reportedAt * 1000).toISOString(),
        selectedText: r.selectedText,
        before: r.before,
        after: r.after,
        counter: r.counter,
      };
    });
    const title = sql`coalesce(excluded.source_title,${sources.sourceTitle})`;
    const reported = sql`coalesce(excluded.reported_at,${sources.reportedAt})`;
    const counter = sql`coalesce(excluded.counter,${sources.counter})`;
    // An older device schema can omit a whole passage. Never combine pieces from different passages.
    const passage = sql`coalesce(excluded.before_text,excluded.after_text,excluded.selected_text) is not null`;
    const changed = await tx
      .insert(sources)
      .values(values)
      .onConflictDoUpdate({
        target: [sources.userId, sources.deviceId, sources.word],
        set: {
          sourceTitle: title,
          reportedAt: reported,
          observedAt: sql`now()`,
          present: true,
          missingRun: null,
          rejected: sql`case when ${sources.sourceTitle} is distinct from ${title} then false else ${sources.rejected} end`,
          ...(run.context
            ? {
                contextCleared: sql`case when ${passage} then false else ${sources.contextCleared} end`,
                before: sql`case when ${passage} then excluded.before_text else ${sources.before} end`,
                after: sql`case when ${passage} then excluded.after_text else ${sources.after} end`,
                selectedText: sql`case when ${passage} then excluded.selected_text else ${sources.selectedText} end`,
              }
            : {}),
          ...(run.counters ? { counter } : {}),
        },
        setWhere: sql`(${sources.sourceTitle},${sources.reportedAt},${sources.present},${sources.missingRun}) is distinct from (${title},${reported},true,null::integer)
 or (${run.context} and ${passage} and (${sources.before},${sources.after},${sources.selectedText}) is distinct from (excluded.before_text,excluded.after_text,excluded.selected_text))
 or (${run.counters} and ${sources.counter} is distinct from ${counter})`,
      })
      .returning({ id: sources.entryId });
    const created = new Set<string>(added.map((a) => a.id));
    const updated = changed.map((c) => c.id).filter((id) => !created.has(id));
    if (updated.length)
      await tx
        .update(entries)
        .set({ work: 'refresh', task: null, workId: null, readyAt: sql`now()`, updatedAt: sql`now()`, revision: sql`${entries.revision}+1` })
        .where(and(eq(entries.userId, userId), inArray(entries.id, updated)));
    return { inserted: added.length, updated: updated.length };
  }
  async finish(user: RequestUser, generation: number, input: Finish) {
    const { deviceId } = input;
    return this.repo.db.transaction(async (tx) => {
      const run = await this.active(tx, user, deviceId, generation);
      if (run.completedAt) return receipt(run);
      if (input.sequence !== run.sequence || !input.clean) throw new ConflictException('Incomplete vocabulary scan');
      const scope = and(eq(sources.userId, user.id), eq(sources.deviceId, deviceId), eq(sources.present, true));
      const [row] = await tx
        .select({ total: sql<number>`count(*)::int`, missing: sql<number>`count(*) filter(where ${sources.missingRun}=${generation})::int` })
        .from(sources)
        .where(scope);
      if (row.missing > 0 && row.missing * 4 >= row.total && !input.confirmDrop) throw new ConflictException('Confirm missing vocabulary words');
      if (row.missing) {
        const marked = tx.$with('marked').as(
          tx
            .update(sources)
            .set({ present: false, missingRun: null, observedAt: sql`now()` })
            .where(and(scope, eq(sources.missingRun, generation)))
            .returning({ id: sources.entryId }),
        );
        await tx
          .with(marked)
          .update(entries)
          .set({ revision: sql`${entries.revision}+1`, updatedAt: sql`now()` })
          .where(and(eq(entries.userId, user.id), inArray(entries.id, tx.select().from(marked))));
      }
      const [done] = await tx
        .update(runs)
        .set({ completedAt: sql`now()`, missing: row.missing })
        .where(and(eq(runs.userId, user.id), eq(runs.generation, generation)))
        .returning();
      await tx
        .update(devices)
        .set({
          lastSync: sql`now()`,
          initialCount: sql`case when ${devices.initialAt} is null then ${row.total - row.missing} else ${devices.initialCount} end`,
          initialAt: sql`coalesce(${devices.initialAt},now())`,
        })
        .where(access(user, deviceId));
      this.logger.log(
        `[vocabulary.import] [end] userId=${user.id} generation=${generation} durationMs=${Date.now() - Date.parse(run.startedAt)} inserted=${done.inserted} updated=${done.updated} missing=${done.missing} - vocabulary import complete`,
      );
      return receipt(done);
    });
  }
}
