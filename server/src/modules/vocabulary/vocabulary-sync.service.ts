import { Injectable } from '@nestjs/common';
import type { VocabularyDaySummary, VocabularySyncEntry, VocabularySyncPage, VocabularySyncStatus } from '@bookorbit/types';
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import type { RequestUser } from '../../common/types/request-user';
import { vocabularyEntries as e, vocabularySources as s, vocabularyRemovals as removed } from '../../db/schema';
import { resolveTimeZone, toTimeZoneStartOfDay } from '../../common/utils/timezone.utils';
import type { VocabularyDayDto, VocabularySyncDto } from './dto/vocabulary.dto';
import { VocabularyRepository } from './vocabulary.repository';

function sourceScope(q: VocabularySyncDto) {
  return and(
    q.books ? inArray(s.bookId, q.books.map(Number)) : undefined,
    q.devices ? inArray(s.deviceId, q.devices) : undefined,
    q.origin === 'web' ? isNull(s.deviceId) : q.origin === 'koreader' ? isNotNull(s.deviceId) : undefined,
    q.matched ? isNotNull(s.bookId) : undefined,
  );
}

@Injectable()
export class VocabularySyncService {
  constructor(private readonly repo: VocabularyRepository) {}

  async day(user: RequestUser, q: VocabularyDayDto): Promise<VocabularyDaySummary> {
    const timezone = resolveTimeZone(user.settings?.timezone);
    const start = toTimeZoneStartOfDay(q.day, timezone);
    const next = new Date(q.day + 'T00:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    const end = toTimeZoneStartOfDay(next.toISOString().slice(0, 10), timezone);
    const { visible } = await this.repo.access(user);
    const language = sql<string>`lower(coalesce(nullif(trim(${e.language}),''), ${q.fallbackLanguage?.trim() ?? ''}))`;
    const v2 = q.schemaVersion === 2;
    const groupKey = v2 ? sql<string>`${e.groupId}` : sql<string>`null::uuid`;
    const calendarDay = sql`coalesce(${e.discoveryDay},to_char(${e.firstSeenAt} at time zone ${timezone}, 'YYYY-MM-DD'))`;
    const groups = this.repo.db
      .select({
        word: e.searchForm,
        language: language.as('observed_language'),
        groupId: groupKey.as('observed_group'),
        label: sql<string>`min(${e.label})`.as('meaning_label'),
      })
      .from(e)
      .where(and(visible, v2 ? sql`${calendarDay}<=${q.day}` : sql`${e.firstSeenAt} < ${end.toISOString()}`))
      .groupBy(e.searchForm, sql`observed_language`, sql`observed_group`)
      .having(v2 ? sql`min(${calendarDay})=${q.day}` : sql`min(${e.firstSeenAt}) >= ${start.toISOString()}`)
      .as('observations');
    const [row] = await this.repo.db.select({ count: sql<number>`count(*)::int` }).from(groups);
    const [activity] =
      q.schemaVersion === 2
        ? await this.repo.db
            .select({
              meanings: sql<number>`count(*) filter(where ${calendarDay}=${q.day})::int`,
              encounters: sql<number>`coalesce(sum((select count(*) from jsonb_array_elements(${e.encounters}) as ev where ev->>'date'=${q.day})),0)::int`,
            })
            .from(e)
            .where(visible)
        : [{}];
    const result: VocabularyDaySummary = { day: q.day, timezone, count: row.count, ...activity };
    if (q.page !== undefined) {
      const size = 50;
      result.items = await this.repo.db
        .select({ word: groups.word, language: groups.language, ...(v2 ? { groupId: groups.groupId, label: groups.label } : {}) })
        .from(groups)
        .orderBy(groups.word, groups.language, groups.groupId)
        .limit(size)
        .offset((q.page - 1) * size);
      if (q.page * size < row.count) result.nextPage = q.page + 1;
    }
    return result;
  }

  async entries(user: RequestUser, q: VocabularySyncDto): Promise<VocabularySyncPage> {
    const access = await this.repo.access(user);
    const limit = q.limit ?? 100;
    const fields = { notes: !!q.notes && !q.summary, context: !!q.context && !q.summary };
    const scope = sourceScope(q);
    const source = and(
      scope,
      q.passage ? sql`(coalesce(${s.selectedText},'')<>'' or coalesce(${s.before},'')<>'' or coalesce(${s.after},'')<>'')` : undefined,
    );
    const filters = and(
      access.visible,
      q.state === 'all' ? undefined : eq(e.archived, q.state === 'archived'),
      q.ids ? inArray(e.id, q.ids) : undefined,
      q.cursor ? gt(e.id, q.cursor) : undefined,
      q.favorite ? eq(e.favorite, true) : undefined,
      q.defined ? ne(e.definition, '') : undefined,
      q.tags ? sql`${e.tags} && ${sql.param(q.tags)}::text[]` : undefined,
      q.excludeTags ? sql`not (${e.tags} && ${sql.param(q.excludeTags)}::text[])` : undefined,
      source ? sql`exists(select 1 from ${s} where ${s.userId}=${e.userId} and ${s.entryId}=${e.id} and (${source}))` : undefined,
    );
    return this.repo.db.transaction(
      async (tx) => {
        const rows = await tx
          .select()
          .from(e)
          .where(filters)
          .orderBy(asc(e.id))
          .limit(limit + 1);
        const items = await this.repo.hydrate(access, rows.slice(0, limit), tx, scope);
        const entries = items.map(
          ({
            id,
            notes,
            definition,
            provider,
            sources,
            term,
            language,
            tags,
            archived,
            favorite,
            firstSeenAt,
            updatedAt,
            revision,
          }): VocabularySyncEntry => ({
            term,
            language,
            tags,
            archived,
            favorite,
            firstSeenAt,
            updatedAt,
            revision,
            entryId: id,
            hasDefinition: !!definition,
            ...(q.summary ? {} : { definition, provider }),
            ...(fields.notes ? { notes } : {}),
            sources: sources.map(
              ({
                id: sourceId,
                word,
                deviceId,
                sourceTitle,
                selectedText,
                before,
                after,
                contextCleared,
                firstObservedAt,
                observedAt,
                reportedAt,
                present,
                bookId,
                book,
                rejected,
                matchedTitle,
              }) => ({
                sourceId,
                word,
                deviceId,
                sourceTitle,
                origin: deviceId ? 'koreader' : 'web',
                firstObservedAt,
                observedAt,
                reportedAt,
                present,
                bookId,
                book,
                rejected,
                matchedTitle,
                contextCleared,
                hasContext: !!(selectedText || before || after),
                ...(fields.context ? { selectedText, before, after } : {}),
              }),
            ),
          }),
        );
        return { schemaVersion: 1, accountId: String(user.id), fields, entries, nextCursor: rows.length > limit ? rows[limit - 1].id : null };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  async status(user: RequestUser, ids: string[]): Promise<VocabularySyncStatus> {
    const access = await this.repo.access(user);
    const known = await this.repo.db
      .select({
        entryId: e.id,
        revision: e.revision,
        state: sql<'active' | 'archived' | 'removed'>`case when ${e.archived} then 'archived' else 'active' end`,
      })
      .from(e)
      .where(and(access.visible, inArray(e.id, ids)))
      .unionAll(
        this.repo.db
          .select({ entryId: removed.entryId, revision: removed.revision, state: sql<'active' | 'archived' | 'removed'>`'removed'` })
          .from(removed)
          .where(and(eq(removed.userId, user.id), inArray(removed.entryId, ids))),
      );
    const byId = new Map(known.map((row) => [row.entryId, row]));
    return { schemaVersion: 1, accountId: String(user.id), entries: ids.map((entryId) => byId.get(entryId) ?? { entryId, state: 'unavailable' }) };
  }
}
