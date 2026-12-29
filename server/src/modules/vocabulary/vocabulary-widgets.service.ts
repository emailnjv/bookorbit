import { BadRequestException, Injectable } from '@nestjs/common';
import { and, or, sql, type SQL } from 'drizzle-orm';
import type {
  VocabularyWidgetsRequest,
  VocabularyWidgetsResponse,
  VocabularyWidgetWord,
  VocabularyWidgetList,
  VocabularyFilter,
} from '@bookorbit/types';
import { vocabularyEntries as e, vocabularySources as s, bookMetadata as meta, books } from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { VocabularyRepository, issues, type Access } from './vocabulary.repository';
import { requireVocabularySync } from './vocabulary.utils';

const pageSize = 6;
const countIf = (condition: SQL) => sql<number>`count(*) filter(where ${condition})::int`;
const source = sql`${s.entryId}=${e.id} and ${s.userId}=${e.userId}`;
const passage = sql`(coalesce(${s.before},'')<>'' or coalesce(${s.after},'')<>'')`;
const joinTitle = sql`from ${s} left join ${books} on ${books.id}=${s.bookId} left join ${meta} on ${meta.bookId}=${s.bookId}`;

@Injectable()
export class VocabularyWidgetsService {
  constructor(private readonly repo: VocabularyRepository) {}

  async read(user: RequestUser, request: VocabularyWidgetsRequest): Promise<VocabularyWidgetsResponse> {
    requireVocabularySync(user);
    this.repo.requireTools();
    const a = await this.repo.access(user);
    const response: VocabularyWidgetsResponse = { schemaVersion: 1, lists: [] };
    const where = this.repo.where(a, {});
    const added =
      request.monthStart === undefined
        ? sql`${e.firstSeenAt}>=date_trunc('month',now())`
        : sql`${e.firstSeenAt}>=to_timestamp(${request.monthStart})`;
    if (request.inbox) {
      const i = issues(a);
      const [inbox] = await this.repo.db
        .select({
          undefined: countIf(i.undefined),
          unmatched: countIf(i.unmatched),
          unknown: countIf(i.unknown),
          duplicates: countIf(i.duplicates),
          any: countIf(or(i.undefined, i.unmatched, i.unknown, i.duplicates)!),
        })
        .from(e)
        .where(where);
      response.inbox = inbox;
    }
    if (request.languages) {
      response.languages = await this.repo.db
        .select({ language: e.language, count: sql<number>`count(*)::int`, defined: countIf(sql`${e.definition}<>''`), added: countIf(added) })
        .from(e)
        .where(where)
        .groupBy(e.language)
        .orderBy(sql`count(*) desc`, e.language)
        .limit(8);
    }
    if (request.lists?.length) response.lists = await this.lists(a, request.lists, added);
    return response;
  }

  private filters(a: Access, list: VocabularyWidgetList) {
    const { kind } = list;
    const value = list.value?.trim();
    if (['tag', 'book', 'author', 'language'].includes(kind) && !value) throw new BadRequestException('Enter a vocabulary filter');
    const filter: VocabularyFilter = {};
    let match: SQL | undefined;
    switch (kind) {
      case 'tag':
        filter.tag = value;
        break;
      case 'language':
        filter.language = value!.toLowerCase();
        break;
      case 'favorite':
        filter.favorite = true;
        break;
      case 'book':
        match = sql`lower(coalesce(${meta.title},${s.sourceTitle}))=lower(${value})`;
        break;
      case 'author':
        match = sql`position(lower(${value}) in lower(${books.primaryAuthorSortName}))>0`;
        break;
      case 'context':
        match = passage;
        break;
      default:
        filter.issue = kind;
    }
    const onSource = and(source, match)!;
    const onPage = and(sql`${s.entryId}=page.id and ${s.userId}=page.user_id`, match)!;
    return { onPage, where: and(this.repo.where(a, filter), match ? sql`exists(select 1 ${joinTitle} where ${onSource})` : undefined)! };
  }

  private async lists(a: Access, lists: VocabularyWidgetList[], added: SQL) {
    // Limit each group before fetching its passage. All requested tiles share one round trip.
    const queries = lists.map((list, slot) => {
      const { where, onPage } = this.filters(a, list);
      const order = list.seed ? sql`hashtextextended(${e.id}::text || ${list.seed},0)` : sql`${e.updatedAt} desc`;
      const details =
        list.kind === 'context'
          ? sql`${s.before} as before,${s.after} as after,${s.selectedText} as "selectedText"`
          : sql`null as before,null as after,null as "selectedText"`;
      return sql`(select ${slot}::int as slot, page.*, b.* from (
       select ${e.id},${e.userId},${e.term} as word,${e.language},${e.definition},${e.provider},${list.notes ? e.notes : sql`null`} as notes,
       count(*) over()::int as total, (count(*) filter(where ${e.definition}<>'') over())::int as defined,
       (count(*) filter(where ${added}) over())::int as added,row_number() over(order by ${order},${e.id}) as rank
       from ${e} where ${where} order by ${order},${e.id} limit ${pageSize} offset ${(list.page ?? 0) * pageSize}
     ) page left join lateral (
       select coalesce(${meta.title},${s.sourceTitle}) as "sourceTitle",${s.bookId} as "bookId",${books.primaryAuthorSortName} as author,${details}
       ${joinTitle} where ${onPage} order by ${s.present} desc,${s.bookId} nulls last,${s.id} limit 1
     ) b on true)`;
    });
    const query = sql`select * from (${sql.join(queries, sql` union all `)}) all_words order by slot,rank`;
    const result = await this.repo.db.execute<
      Record<string, unknown> & VocabularyWidgetWord & { slot: number; total: number; defined: number; added: number }
    >(query);
    const pages: VocabularyWidgetsResponse['lists'] = lists.map(() => ({ rows: [], total: 0, defined: 0, added: 0 }));
    for (const row of result.rows) {
      const { slot, total, defined, added, word, definition, provider, language, sourceTitle, author, bookId, notes, before, after, selectedText } =
        row;
      const page = pages[slot];
      page.total = total;
      page.defined = defined;
      page.added = added;
      page.rows.push({
        word,
        definition,
        provider,
        language,
        sourceTitle: sourceTitle ?? undefined,
        author: author ?? undefined,
        bookId: bookId ?? undefined,
        notes: notes ?? undefined,
        before: before ?? undefined,
        after: after ?? undefined,
        selectedText: selectedText ?? undefined,
      });
    }
    return pages;
  }
}
