import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, eq, gt, inArray, sql, count } from 'drizzle-orm';
import { open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VocabularyFilter, VocabularyJob, VocabularyBulk, VocabularyExport, VocabularySelection } from '@bookorbit/types';
import {
  vocabularyImports as imports,
  vocabularyEntries as e,
  vocabularySources as s,
  vocabularyJobs as j,
  vocabularySelectionItems as items,
  books,
  bookMetadata as meta,
} from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { VocabularyRepository, type Access } from './vocabulary.repository';
import { meaningList } from './vocabulary-meanings';
import { exportRecord, exportStart, exportTypes } from './vocabulary-export';
type Job = typeof j.$inferSelect;
const jobFile = (job: Job) => join(tmpdir(), `bookorbit-vocab-${job.id}`);
const valid = (uid: number, id: string) => and(eq(j.userId, uid), eq(j.id, id), sql`${j.expiresAt}>now()`);
function summary({ id, state, processed, skipped, total, format, expiresAt }: Job): VocabularyJob {
  return { id, state, processed, skipped, total, format, expiresAt };
}
const expires = () => new Date(Date.now() + 30 * 60000).toISOString();
@Injectable()
export class VocabularyJobs {
  private readonly logger = new Logger(VocabularyJobs.name);
  constructor(private readonly repo: VocabularyRepository) {}
  async select(user: RequestUser, filter: VocabularyFilter): Promise<VocabularySelection> {
    this.repo.requireTools();
    const a = await this.repo.access(user);
    return this.repo.db.transaction(async (tx) => {
      const [job] = await tx.insert(j).values({ kind: 'selection', filter, userId: user.id, state: 'ready', expiresAt: expires() }).returning();
      const result = await tx.execute(
        sql`insert into ${items} (user_id,selection_id,entry_id,revision) select ${user.id},${job.id},${e.id},${e.revision} from ${e} where ${this.repo.where(a, filter)}`,
      );
      const total = result.rowCount ?? 0;
      const rows = await tx
        .select({ term: e.term })
        .from(items)
        .innerJoin(e, and(eq(e.userId, user.id), eq(items.entryId, e.id)))
        .where(and(eq(items.userId, user.id), eq(items.selectionId, job.id)))
        .limit(4);
      const [missing] = await tx
        .select({
          missingLanguages: sql<number>`count(*) filter(where ${e.language}='' and ${e.languageOrigin}<>'manual')::int`,
          missingDefinitions: sql<number>`count(*) filter(where ${e.definition}='' and ${e.definitionOrigin}<>'manual')::int`,
        })
        .from(items)
        .innerJoin(e, and(eq(e.userId, user.id), eq(items.entryId, e.id)))
        .where(and(eq(items.userId, user.id), eq(items.selectionId, job.id)));
      await tx.update(j).set({ total }).where(valid(user.id, job.id));
      return { id: job.id, total, ...missing, sample: rows.map((r) => r.term), expiresAt: job.expiresAt };
    });
  }
  private async find(uid: number, id: string, kind: Job['kind']) {
    const [job] = await this.repo.db
      .select()
      .from(j)
      .where(and(valid(uid, id), eq(j.kind, kind)));
    if (!job) throw new NotFoundException('Vocabulary job expired or unavailable');
    return job;
  }
  async status(user: RequestUser, id: string, kind: 'bulk' | 'export') {
    return summary(await this.find(user.id, id, kind));
  }
  async cancel(user: RequestUser, id: string, kind: 'bulk' | 'export') {
    const job = await this.find(user.id, id, kind);
    await this.repo.db.update(j).set({ state: 'canceled' }).where(valid(user.id, id));
    if (kind === 'export') await rm(jobFile(job), { force: true });
    return { canceled: true };
  }
  async start(user: RequestUser, dto: VocabularyBulk | VocabularyExport) {
    this.repo.requireTools();
    const selection = await this.find(user.id, dto.selectionId, 'selection');
    if (!selection.total) throw new BadRequestException('Choose at least one word');
    const bulk = 'action' in dto;
    if (bulk && dto.action === 'tag' && !dto.value?.trim()) throw new BadRequestException('Enter a tag');
    if (bulk && dto.action === 'language' && (!dto.value || dto.value.length > 40 || !/^[a-zA-Z]{2,8}(-[a-zA-Z0-9]{1,8})*$/.test(dto.value)))
      throw new BadRequestException('Invalid language');
    if (bulk && dto.action === 'fill' && dto.value && !['language', 'definitions', 'both'].includes(dto.value))
      throw new BadRequestException('Invalid processing task');
    const actionKey = bulk ? JSON.stringify([dto.action, dto.value ?? null]) : null;
    const [job] = await this.repo.db
      .insert(j)
      .values({
        userId: user.id,
        actionKey,
        filter: selection.filter,
        selectionId: selection.id,
        kind: bulk ? 'bulk' : 'export',
        requestId: bulk ? dto.requestId : null,
        format: bulk ? null : dto.format,
        total: selection.total,
        expiresAt: selection.expiresAt,
      })
      .onConflictDoNothing()
      .returning();
    if (!job && bulk) {
      const [prev] = await this.repo.db
        .select()
        .from(j)
        .where(and(eq(j.userId, user.id), eq(j.requestId, dto.requestId), eq(j.selectionId, selection.id)));
      if (prev && prev.actionKey === actionKey) return summary(prev);
      throw new ConflictException('Request ID belongs to another selection');
    }
    void this.process(user, job, dto).catch((err) =>
      this.logger.error(
        `[vocabulary.job] [fail] userId=${user.id} jobId=${job.id} durationMs=0 errorClass=${err.constructor.name} error="job cleanup failed" - job unavailable`,
      ),
    );
    return summary(job);
  }
  private check(a: Access, job: Job) {
    return and(a.visible, eq(items.userId, a.uid), eq(items.selectionId, job.selectionId!), eq(items.revision, e.revision));
  }
  private async verify(a: Access, job: Job) {
    const [r] = await this.repo.db.select({ n: count() }).from(items).innerJoin(e, eq(items.entryId, e.id)).where(this.check(a, job));
    if (r.n !== job.total) throw new ConflictException('Selection or access changed. Recreate the export.');
  }
  async download(user: RequestUser, id: string) {
    this.repo.requireTools();
    const job = await this.find(user.id, id, 'export');
    if (job.state !== 'ready' || !job.format) throw new ConflictException('Export unavailable');
    try {
      await this.verify(await this.repo.access(user), job);
    } catch (err) {
      if (err instanceof ConflictException) await this.cancel(user, id, 'export');
      throw err;
    }
    const [extension, mime] = exportTypes[job.format];
    const file = await open(jobFile(job), 'r').catch(() => {
      throw new NotFoundException('Export expired');
    });
    return { extension, mime, stream: file.createReadStream() };
  }
  private async process(user: RequestUser, job: Job, dto: VocabularyBulk | VocabularyExport) {
    const started = Date.now(),
      uid = user.id;
    this.logger.log(`[vocabulary.job] [start] userId=${uid} jobId=${job.id} kind=${job.kind} total=${job.total} - processing selection`);
    let processed = 0,
      skipped = 0,
      cursor: string | undefined;
    try {
      const file = 'format' in dto ? await open(jobFile(job), 'wx', 0o600) : null;
      try {
        if (file && 'format' in dto) await file.writeFile(exportStart(dto, uid, job.filter ?? {}));
        while (processed < job.total) {
          const a = await this.repo.access(user);
          const [active] = await this.repo.db.select({ state: j.state }).from(j).where(valid(uid, job.id));
          if (active?.state !== 'running') throw new ConflictException('Canceled');
          const page = await this.repo.db
            .select({ id: items.entryId })
            .from(items)
            .where(and(eq(items.userId, uid), eq(items.selectionId, dto.selectionId), cursor ? gt(items.entryId, cursor) : undefined))
            .orderBy(items.entryId)
            .limit(100);
          if (!page.length) throw new ConflictException('Expired selection');
          const ids = page.map((r) => r.id);
          cursor = ids.at(-1);
          if ('action' in dto) skipped += ids.length - (await this.apply(a, job, ids, dto));
          else if (file) {
            const rows = await this.repo.db
              .select({ entry: e })
              .from(items)
              .innerJoin(e, eq(items.entryId, e.id))
              .where(and(this.check(a, job), inArray(e.id, ids)))
              .orderBy(e.id);
            if (rows.length !== ids.length) throw new ConflictException('Selection changed');
            const entries = await this.repo.hydrate(
              a,
              rows.map((r) => r.entry),
            );
            if (dto.format === 'json' || dto.format === 'markdown')
              entries.forEach((entry, i) => {
                entry.meanings = meaningList(rows[i].entry);
              });
            await file.writeFile(entries.map((v, i) => exportRecord(v, dto, processed + i === 0)).join(''));
          }
          processed += ids.length;
          await this.repo.db.update(j).set({ processed, skipped }).where(valid(uid, job.id));
        }
        if (file && job.format === 'json') await file.writeFile(']}');
      } finally {
        await file?.close();
      }
      if (file) {
        await this.verify(await this.repo.access(user), job);
        // An account deletion cascades the job row before the next cleanup pass.
        setTimeout(
          () => {
            void rm(jobFile(job), { force: true }).catch(() =>
              this.logger.warn(
                `[vocabulary.cleanup] [fail] userId=${uid} jobId=${job.id} durationMs=0 errorClass=FileError error="expiry cleanup failed" - file retained`,
              ),
            );
          },
          Math.max(0, Date.parse(job.expiresAt) - Date.now()),
        ).unref();
      }
      const [finished] = await this.repo.db
        .update(j)
        .set({ state: 'ready' })
        .where(and(valid(uid, job.id), eq(j.state, 'running')))
        .returning({ id: j.id });
      if (!finished) throw new ConflictException('Canceled');
      this.logger.log(
        `[vocabulary.job] [end] userId=${uid} jobId=${job.id} durationMs=${Date.now() - started} processed=${processed} skipped=${skipped} - selection complete`,
      );
    } catch (err) {
      if (job.format) await rm(jobFile(job), { force: true });
      await this.repo.db
        .update(j)
        .set({ state: 'failed' })
        .where(and(valid(uid, job.id), eq(j.state, 'running')));
      this.logger.warn(
        `[vocabulary.job] [fail] userId=${uid} jobId=${job.id} durationMs=${Date.now() - started} errorClass=${err instanceof Error ? err.name : 'Unknown'} error="selection changed or canceled" - processing stopped`,
      );
    }
  }
  private async apply(a: Access, job: Job, ids: string[], dto: VocabularyBulk) {
    const count = await this.repo.db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: e.id })
        .from(items)
        .innerJoin(e, eq(items.entryId, e.id))
        .where(and(this.check(a, job), inArray(e.id, ids)))
        .orderBy(e.id)
        .for('update', { of: e });
      let eligible = rows.map((r) => r.id);
      if (!eligible.length) return 0;
      if (dto.action === 'match') {
        const matched = await tx.execute<{ entry_id: string }>(sql`with candidates as (
 select ${s.id} sid,min(${books.id}) bid from ${s} join ${meta} on lower(${meta.title})=lower(trim(${s.sourceTitle})) join ${books} on ${books.id}=${meta.bookId}
 where ${s.userId}=${a.uid} and ${inArray(s.entryId, eligible)} and ${s.bookId} is null and not ${s.rejected} and ${a.allowed}
 group by ${s.id} having count(*)=1)
 update ${s} set book_id=candidates.bid,matched_title=source_title from candidates where ${s.userId}=${a.uid} and ${s.id}=candidates.sid returning entry_id`);
        eligible = [...new Set(matched.rows.map((r) => r.entry_id))];
      }
      if (!eligible.length) return 0;
      const patch =
        dto.action === 'tag'
          ? { tags: sql`array_append(${e.tags},${dto.value?.trim()})` }
          : dto.action === 'language'
            ? {
                language: dto.value!.toLowerCase(),
                languageOrigin: 'manual',
                task: null,
                work: 'refresh' as const,
                readyAt: sql`now()`,
                workId: null,
                proposal: null,
              }
            : dto.action === 'match' || dto.action === 'fill'
              ? {
                  task:
                    dto.action === 'match'
                      ? null
                      : dto.value === 'language'
                        ? ('language' as const)
                        : dto.value === 'definitions'
                          ? ('definitions' as const)
                          : ('both' as const),
                  work: dto.action === 'fill' ? ('fill' as const) : ('refresh' as const),
                  readyAt: sql`now()`,
                  workId: null,
                }
              : { archived: dto.action === 'archive', work: null, readyAt: null, workId: null };
      const changed = await tx
        .update(e)
        .set({ ...patch, revision: sql`${e.revision}+1`, updatedAt: sql`now()` })
        .where(
          and(
            eq(e.userId, a.uid),
            inArray(e.id, eligible),
            dto.action === 'fill'
              ? sql`not ${e.archived} and ((${dto.value !== 'definitions'} and ${e.language}='' and ${e.languageOrigin}<>'manual') or (${dto.value !== 'language'} and ${e.definition}='' and ${e.definitionOrigin}<>'manual'))`
              : undefined,
            dto.action === 'tag' ? sql`cardinality(${e.tags})<32 and not (${dto.value?.trim()}=any(${e.tags}))` : undefined,
          ),
        )
        .returning({ id: e.id });
      return changed.length;
    });
    if (count) this.repo.changed(a.uid);
    return count;
  }
  @Cron('*/5 * * * *', { waitForCompletion: true })
  async cleanup() {
    await this.repo.db.delete(imports).where(sql`${imports.startedAt}<now()-interval '7 days'`);
    const expired = await this.repo.db
      .select()
      .from(j)
      .where(sql`${j.expiresAt}<=now()`)
      .limit(200);
    for (const job of expired) if (job.format) await rm(jobFile(job), { force: true });
    if (expired.length)
      await this.repo.db.delete(j).where(
        inArray(
          j.id,
          expired.map((job) => job.id),
        ),
      );
  }
}
