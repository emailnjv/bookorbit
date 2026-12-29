import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  vocabularyEntries as e,
  vocabularySources as s,
  vocabularyDevices as devices,
  vocabularyJobs as jobs,
  vocabularyRemovals as removals,
} from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import type { VocabularyQueryDto, VocabularyBookQueryDto, VocabularyEditDto, VocabularyWriteDto } from './dto/vocabulary.dto';
import { VocabularyRepository, type Access } from './vocabulary.repository';
import { vocabularyKey } from './vocabulary.utils';

@Injectable()
export class VocabularyService {
  async list(user: RequestUser, query: VocabularyQueryDto) {
    return this.repo.list(await this.repo.access(user), query);
  }
  async info(user: RequestUser, query: VocabularyQueryDto) {
    return this.repo.info(await this.repo.access(user), query);
  }
  async stats(user: RequestUser, query: VocabularyQueryDto) {
    return this.repo.stats(await this.repo.access(user), query);
  }
  async books(user: RequestUser, query: VocabularyBookQueryDto) {
    return this.repo.books(await this.repo.access(user), query.q);
  }
  async detail(user: RequestUser, id: string) {
    return this.repo.detail(await this.repo.access(user), id);
  }
  constructor(private readonly repo: VocabularyRepository) {}
  private async book(a: Access, bookId?: number) {
    if (!bookId) return;
    const [book] = await this.repo.books(a, bookId);
    if (!book) throw new NotFoundException('Book unavailable');
    return book;
  }
  async create(user: RequestUser, dto: VocabularyWriteDto) {
    const a = await this.repo.access(user);
    const { bookId, ...fields } = dto;
    const book = await this.book(a, bookId);
    const id = await this.repo.db.transaction(async (tx) => {
      const [entry] = await tx
        .insert(e)
        .values({
          ...fields,
          userId: a.uid,
          language: fields.language.toLowerCase(),
          term: fields.term.trim(),
          searchForm: vocabularyKey(fields.term),
        })
        .returning({ id: e.id });
      await tx.insert(s).values({ entryId: entry.id, userId: a.uid, word: fields.term, bookId, matchedTitle: book?.title, sourceTitle: book?.title });
      return entry.id;
    });
    return this.repo.detail(a, id);
  }
  async edit(user: RequestUser, id: string, dto: VocabularyEditDto) {
    const a = await this.repo.access(user);
    const { sourceId, revision, bookId, targetId, reject, ...fields } = dto;
    if ((targetId || bookId || reject) && !sourceId) throw new BadRequestException('Choose a source');
    const book = await this.book(a, bookId);
    await this.repo.db.transaction(async (tx) => {
      const [entry] = await tx
        .update(e)
        .set({
          ...fields,
          ...(fields.term ? { term: fields.term.trim(), searchForm: vocabularyKey(fields.term) } : {}),
          ...(fields.language ? { language: fields.language.toLowerCase() } : {}),
          revision: sql`${e.revision}+1`,
          updatedAt: sql`now()`,
        })
        .where(and(a.visible, eq(e.id, id), eq(e.revision, revision)))
        .returning();
      if (!entry) throw new ConflictException('Reload this word before editing');
      if (!sourceId) return;
      const source = and(eq(s.id, sourceId), eq(s.entryId, id), eq(s.userId, a.uid));
      if (targetId) {
        if (targetId === id) throw new BadRequestException('Choose another entry');
        const [target] = await tx
          .update(e)
          .set({ updatedAt: sql`now()`, revision: sql`${e.revision}+1` })
          .where(and(a.visible, eq(e.id, targetId), eq(e.searchForm, entry.searchForm), eq(e.archived, false)))
          .returning({ id: e.id });
        if (!target) throw new NotFoundException('Choose an active entry for this word');
        const moved = await tx.update(s).set({ entryId: targetId }).where(source).returning({ id: s.id });
        if (!moved.length) throw new NotFoundException('Source unavailable');
        const [left] = await tx
          .select({ id: s.id })
          .from(s)
          .where(and(eq(s.entryId, id), eq(s.userId, a.uid)))
          .limit(1);
        if (!left)
          await tx
            .update(e)
            .set({ archived: true })
            .where(and(eq(e.userId, a.uid), eq(e.id, id)));
      } else {
        const changed = await tx
          .update(s)
          .set({ bookId: bookId ?? null, rejected: !!reject, matchedTitle: book ? sql`coalesce(${s.sourceTitle},${book.title})` : null })
          .where(source)
          .returning({ id: s.id });
        if (!changed.length) throw new NotFoundException('Source unavailable');
      }
    });
    return this.repo.detail(a, targetId ?? id);
  }
  async purge(user: RequestUser, deviceId: string, contextOnly: boolean) {
    const uid = user.id;
    return this.repo.db.transaction(async (tx) => {
      const [device] = await tx
        .update(devices)
        .set({ blocked: true, generation: null, ...(!contextOnly ? { initialCount: 0, initialAt: null, lastSync: null } : {}) })
        .where(and(eq(devices.userId, uid), eq(devices.deviceId, deviceId)))
        .returning();
      if (!device) throw new NotFoundException('Device unavailable');
      const where = and(eq(s.userId, uid), eq(s.deviceId, deviceId));
      const affected = tx.select({ id: s.entryId }).from(s).where(where);
      await tx
        .update(e)
        .set({ revision: sql`${e.revision}+1`, updatedAt: sql`now()` })
        .where(and(eq(e.userId, uid), inArray(e.id, affected)));
      if (contextOnly) await tx.update(s).set({ before: null, after: null, selectedText: null, contextCleared: true }).where(where);
      else {
        const removed = tx.$with('removed_entries').as(
          tx
            .delete(e)
            .where(
              and(
                eq(e.userId, uid),
                inArray(e.id, affected),
                eq(e.definition, ''),
                eq(e.notes, ''),
                eq(e.language, ''),
                eq(e.favorite, false),
                eq(e.archived, false),
                sql`cardinality(${e.tags})=0 and not exists(select 1 from ${s} where ${s.userId}=${uid} and ${s.entryId}=${e.id} and (${s.deviceId} is distinct from ${deviceId} or ${s.word}<>${e.term}))`,
              ),
            )
            .returning({ userId: e.userId, entryId: e.id, revision: e.revision }),
        );
        await tx
          .with(removed)
          .insert(removals)
          .select(
            tx
              .select({
                userId: removed.userId,
                entryId: removed.entryId,
                revision: removed.revision,
                removedAt: sql<string>`now()`.as('removed_at'),
              })
              .from(removed),
          );
        await tx.delete(s).where(where);
      }
      await tx
        .update(jobs)
        .set({ state: 'canceled', expiresAt: sql`now()` })
        .where(and(eq(jobs.userId, uid), eq(jobs.kind, 'export')));
      return { removed: true };
    });
  }
}
