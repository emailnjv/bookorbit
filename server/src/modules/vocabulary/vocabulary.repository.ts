import { Optional } from '@nestjs/common';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import type { ConfigType } from '@nestjs/config';
import { appConfig } from '../../config/config';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql, type SQL, or, ilike } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type {
  VocabularyFilter,
  VocabularyInfo,
  VocabularyBook,
  VocabularyEntry,
  VocabularyPage,
  VocabularyGroup,
  VocabularyOverview,
  VocabularyIssue,
} from '@bookorbit/types';
import { DB } from '../../db';
import type * as schema from '../../db/schema';
import {
  vocabularyEntries as e,
  vocabularySources as s,
  vocabularyDevices as d,
  books,
  bookMetadata as meta,
  wallabagEntries as articles,
} from '../../db/schema';
import { openableBooks } from '../../common/book-clues/book-clues';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import type { RequestUser } from '../../common/types/request-user';
import type { VocabularyQueryDto } from './dto/vocabulary.dto';
import { meaningList } from './vocabulary-meanings';
import { vocabularyKey } from './vocabulary.utils';

export type VocabDb = NodePgDatabase<typeof schema>;
export type Entry = typeof e.$inferSelect;
export interface Access {
  uid: number;
  allowed: SQL;
  visible: SQL;
}
const ownSource = sql`${s.userId}=${e.userId} and ${s.entryId}=${e.id}`;
const hasSource = (condition: SQL) => sql`exists(select 1 from ${s} where ${ownSource} and (${condition}))`;
const context = hasSource(sql`coalesce(${s.selectedText},'')<>'' or coalesce(${s.before},'')<>'' or coalesce(${s.after},'')<>''`);
const matched = hasSource(sql`${s.bookId} is not null`);
const duplicate = (a: Access) =>
  sql`exists(select 1 from vocabulary_entries other where other.user_id=${e.userId} and other.search_form=${e.searchForm} and other.id<>${e.id} and other.archived=false and not (other.id=any(${e.ignored})) and not (${e.id}=any(other.ignored)) and not exists(select 1 from user_preferences p where p.user_id=${a.uid} and p.category='vocabulary' and p.data->>'duplicates'='separate') and not exists(select 1 from vocabulary_sources os where os.user_id=other.user_id and os.entry_id=other.id and os.book_id is not null and not exists(select 1 from ${books} where ${books.id}=os.book_id and ${a.allowed})))`;
export function issues(a: Access): Record<VocabularyIssue, SQL> {
  return {
    review: sql`${e.proposal} is not null`,
    defined: sql`${e.definition}<>''`,
    undefined: eq(e.definition, ''),
    unknown: eq(e.language, ''),
    context,
    matched,
    unmatched: sql`not ${matched}`,
    duplicates: duplicate(a),
    missing: hasSource(eq(s.present, false)),
    ambiguous: hasSource(
      sql`${s.bookId} is null and not ${s.rejected} and ${s.sourceTitle} is not null and exists(select 1 from ${meta} join ${books} on ${books.id}=${meta.bookId} where lower(${meta.title})=lower(trim(${s.sourceTitle})) and ${a.allowed} offset 1 limit 1)`,
    ),
  };
}
const bookColumns = {
  bookId: books.id,
  language: meta.language,
  title: sql<string>`coalesce(${meta.title},'')`,
  author: books.primaryAuthorSortName,
  article: sql<boolean>`exists(select 1 from ${articles} where ${articles.bookId}=${books.id})`,
};
const escapeLike = (q: string) => q.replace(/[\\%_]/g, '\\$&');
@Injectable()
export class VocabularyRepository {
  constructor(
    @Inject(DB) readonly db: VocabDb,
    private readonly libraries: LibraryScopeService,
    @Inject(appConfig.KEY) private readonly config: ConfigType<typeof appConfig>,
    @Optional() private readonly changes?: BookChangesService,
  ) {}
  changed(userId: number) {
    this.changes?.notify({ userId });
  }
  requireTools() {
    if (!this.config.vocabularyTools) throw new ForbiddenException('Vocabulary tools are disabled');
  }
  async access(user: RequestUser): Promise<Access> {
    const allowed = and(
      sql`not exists(select 1 from ${articles} where ${articles.bookId}=${books.id} and ${articles.userId}<>${user.id})`,
      openableBooks(this.db, {
        libraryIds: await this.libraries.visibleIds(user),
        contentFilters: user.isSuperuser ? undefined : user.contentFilters,
      }),
    )!;
    const denied = hasSource(sql`${s.bookId} is not null and not exists(select 1 from ${books} where ${books.id}=${s.bookId} and ${allowed})`);
    return { uid: user.id, allowed, visible: and(eq(e.userId, user.id), sql`not ${denied}`)! };
  }
  where(a: Access, f: VocabularyFilter) {
    const q = f.q?.trim();
    return and(
      a.visible,
      eq(e.archived, f.archived ?? false),
      f.ids ? inArray(e.id, f.ids) : undefined,
      f.language !== undefined ? eq(e.language, f.language) : undefined,
      f.favorite !== undefined ? eq(e.favorite, f.favorite) : undefined,
      f.tag ? sql`${e.tags} @> array[${f.tag}]::text[]` : undefined,
      f.issue ? issues(a)[f.issue] : undefined,
      ...(f.also ?? []).map((issue) => issues(a)[issue]),
      f.deviceId ? hasSource(eq(s.deviceId, f.deviceId)) : undefined,
      f.bookId ? hasSource(eq(s.bookId, f.bookId)) : undefined,
      f.from ? sql`${e.firstSeenAt}>=${f.from}::timestamptz` : undefined,
      f.until ? sql`${e.firstSeenAt}<${f.until}::timestamptz` : undefined,
      q
        ? or(
            ilike(e.searchForm, '%' + escapeLike(vocabularyKey(q)) + '%'),
            ilike(e.definition, '%' + escapeLike(q) + '%'),
            hasSource(ilike(s.sourceTitle, '%' + escapeLike(q) + '%')),
          )
        : undefined,
    )!;
  }
  async books(a: Access, q: string | number) {
    return this.db
      .select(bookColumns)
      .from(books)
      .innerJoin(meta, eq(meta.bookId, books.id))
      .where(and(a.allowed, typeof q === 'number' ? eq(books.id, q) : ilike(meta.title, '%' + escapeLike(q) + '%')))
      .orderBy(asc(meta.title), books.id)
      .limit(20);
  }
  async hydrate(a: Access, rows: Entry[], db: VocabDb = this.db, sourceScope?: SQL): Promise<VocabularyEntry[]> {
    if (!rows.length) return [];
    const sources = await db
      .select()
      .from(s)
      .where(
        and(
          eq(s.userId, a.uid),
          sourceScope,
          inArray(
            s.entryId,
            rows.map((r) => r.id),
          ),
        ),
      )
      .orderBy(s.id);
    const ids = sources.flatMap((r) => (r.bookId ? [r.bookId] : []));
    const linked = ids.length
      ? await db
          .select(bookColumns)
          .from(books)
          .innerJoin(meta, eq(books.id, meta.bookId))
          .where(and(a.allowed, inArray(books.id, ids)))
      : [];
    const booksById = new Map<number, VocabularyBook>(linked.map((b) => [b.bookId, b]));
    const byId = new Map<string, VocabularyEntry['sources']>();
    for (const {
      entryId,
      id,
      deviceId,
      word,
      sourceTitle,
      selectedText,
      before,
      after,
      reportedAt,
      firstObservedAt,
      contextCleared,
      observedAt,
      counter,
      present,
      bookId,
      matchedTitle,
      rejected,
    } of sources) {
      const group = byId.get(entryId) ?? [];
      group.push({
        id,
        deviceId,
        word,
        sourceTitle,
        selectedText,
        before,
        after,
        reportedAt,
        firstObservedAt,
        contextCleared,
        observedAt,
        counter,
        present,
        bookId,
        matchedTitle,
        rejected,
        book: bookId ? booksById.get(bookId) : undefined,
      });
      byId.set(entryId, group);
    }
    return rows.map(
      ({
        id,
        term,
        language,
        definition,
        provider,
        notes,
        tags,
        archived,
        favorite,
        firstSeenAt,
        updatedAt,
        revision,
        classification,
        domains,
        label,
        groupId,
        encounters,
        discoveryDay,
      }) => ({
        groupId,
        classification,
        domains,
        label,
        encounters,
        discoveryDay: discoveryDay ?? undefined,
        id,
        term,
        language,
        definition,
        provider,
        notes,
        tags,
        archived,
        favorite,
        firstSeenAt,
        updatedAt,
        revision,
        sources: byId.get(id) ?? [],
      }),
    );
  }
  async list(a: Access, f: VocabularyQueryDto): Promise<VocabularyPage> {
    const limit = f.limit ?? 40;
    const cursor = f.cursor
      ? sql`(${e.firstSeenAt},${e.id})<(select first_seen_at,id from vocabulary_entries where user_id=${a.uid} and id=${f.cursor})`
      : undefined;
    const rows = await this.db
      .select()
      .from(e)
      .where(and(this.where(a, f), cursor))
      .orderBy(desc(e.firstSeenAt), desc(e.id))
      .limit(limit + 1);
    return { items: await this.hydrate(a, rows.slice(0, limit)), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
  }
  async detail(a: Access, id: string) {
    const rows = await this.db
      .select()
      .from(e)
      .where(and(a.visible, eq(e.id, id)));
    if (!rows.length) throw new NotFoundException('Vocabulary entry unavailable');
    const [entry] = await this.hydrate(a, rows);
    const { languageOrigin, definitionOrigin, primaryOrigin, proposal } = rows[0];
    Object.assign(entry, { languageOrigin, definitionOrigin, primaryOrigin, proposal, meanings: meaningList(rows[0]) });
    const titles = [...new Set(entry.sources.flatMap((src) => (src.sourceTitle && !src.bookId && !src.rejected ? [src.sourceTitle.trim()] : [])))];
    if (titles.length) {
      const candidates = await this.db.execute<
        Record<string, unknown> & VocabularyBook & { lookup: string }
      >(sql`select t.lookup,b.* from unnest(${sql.param(titles)}::text[]) t(lookup)
 cross join lateral (select ${books.id} as "bookId",${meta.title} as title,${books.primaryAuthorSortName} as author,${bookColumns.article} as article
 from ${meta} join ${books} on ${books.id}=${meta.bookId} where lower(${meta.title})=lower(t.lookup) and ${a.allowed} order by ${books.id} limit 12) b`);
      for (const src of entry.sources)
        if (!src.bookId && !src.rejected) src.candidates = candidates.rows.filter((c) => c.lookup === src.sourceTitle?.trim());
    }
    return entry;
  }
  async devices(uid: number) {
    return this.db
      .select({
        deviceId: d.deviceId,
        lastSync: d.lastSync,
        initialCount: d.initialCount,
        initialAt: d.initialAt,
        blocked: d.blocked,
        entries: sql<number>`count(distinct ${s.entryId})::int`,
        words: sql<number>`count(${s.id})::int`,
        context: sql<number>`count(${s.id}) filter(where ${s.before} is not null or ${s.after} is not null or ${s.selectedText} is not null)::int`,
      })
      .from(d)
      .leftJoin(s, and(eq(s.userId, d.userId), eq(s.deviceId, d.deviceId)))
      .where(eq(d.userId, uid))
      .groupBy(d.userId, d.deviceId)
      .orderBy(desc(d.lastSync))
      .limit(100);
  }
  async info(a: Access, f: VocabularyQueryDto): Promise<VocabularyInfo> {
    const filter = this.where(a, f);
    const [summary] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(e)
      .where(filter);
    const groups = await this.db
      .select({
        value: sql<string>`${s.bookId}::text`,
        label: sql<string>`coalesce(${meta.title},'Untitled')`,
        count: sql<number>`count(distinct ${e.id})::int`,
      })
      .from(e)
      .innerJoin(s, and(eq(s.userId, a.uid), eq(e.id, s.entryId)))
      .innerJoin(meta, eq(meta.bookId, s.bookId))
      .where(filter)
      .groupBy(s.bookId, meta.title)
      .orderBy(desc(sql`count(distinct ${e.id})`), s.bookId)
      .limit(50);
    return { toolsEnabled: this.config.vocabularyTools, total: summary.total, books: groups, devices: await this.devices(a.uid) };
  }
  async stats(a: Access, f: VocabularyQueryDto): Promise<VocabularyOverview> {
    this.requireTools();
    const zone = f.timezone || 'UTC';
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
    } catch {
      throw new BadRequestException('Invalid timezone');
    }
    const where = this.where(a, f),
      conditions = issues(a);
    const total = (expr: SQL) => sql<number>`count(*) filter(where ${expr})::int`;
    const [metrics] = await this.db
      .select({
        total: sql<number>`count(*)::int`,
        acquired: sql<number>`count(distinct ${e.groupId})::int`,
        encounters: sql<number>`coalesce(sum(jsonb_array_length(${e.encounters})),0)::int`,
        defined: total(conditions.defined),
        matched: total(matched),
        context: total(context),
        unknown: total(conditions.unknown),
        duplicates: total(conditions.duplicates),
        missing: total(conditions.missing),
        ambiguous: total(conditions.ambiguous),
      })
      .from(e)
      .where(where);
    const [archive] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(e)
      .where(this.where(a, { ...f, archived: true }));
    const offset = 20 * (f.groupPage ?? 0);
    const grain = f.grain ?? 'day';
    const out = await this.db.execute<Record<string, unknown> & VocabularyGroup & { kind: keyof VocabularyOverview['groups'] }>(sql`
 with picked as materialized (select ${e.id},${e.tags},${e.language},to_char(date_trunc(${grain},${e.firstSeenAt} at time zone ${zone}),'YYYY-MM-DD') as day from ${e} where ${where}),
 groups as (
 select 'languages' as kind,language as value,language as label,count(*)::int as count from picked group by language
 union all select 'tags',tag,tag,count(*)::int from picked cross join lateral unnest(tags) tag where (${f.tag ?? null}::text is null or tag=${f.tag ?? null}) group by tag
 union all select 'days',day,day,count(*)::int from picked group by day
 union all select 'devices',s.device_id,s.device_id,count(distinct p.id)::int from picked p join vocabulary_sources s on s.entry_id=p.id and s.user_id=${a.uid} where s.device_id is not null and (${f.deviceId ?? null}::text is null or s.device_id=${f.deviceId ?? null}) group by s.device_id
 union all select 'books',s.book_id::text,coalesce(m.title,'Untitled'),count(distinct p.id)::int from picked p join vocabulary_sources s on s.entry_id=p.id and s.user_id=${a.uid} join book_metadata m on m.book_id=s.book_id where (${f.bookId ?? null}::int is null or s.book_id=${f.bookId ?? null}) group by s.book_id,m.title)
 select * from (select *,row_number() over(partition by kind order by case when kind='days' then value end desc,count desc,value) as rn from groups) ranked where rn>${offset} and rn<=${offset + 21} order by kind,rn`);
    const groups: VocabularyOverview['groups'] = { days: [], tags: [], books: [], devices: [], languages: [] };
    let hasMore = false;
    for (const { kind, value, label, count } of out.rows) {
      if (groups[kind].length === 20) hasMore = true;
      else groups[kind].push({ value, label, count });
    }
    return { ...metrics, archived: archive.count, hasMore, groups, devices: await this.devices(a.uid) };
  }
}
