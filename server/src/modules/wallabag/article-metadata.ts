import { Inject, Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, inArray, sql, or, arrayOverlaps, desc } from 'drizzle-orm';
import { load } from 'cheerio';
import type { RequestUser } from '../../common/types/request-user';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { buildContentFilterClauses } from '../../common/utils/content-filter-sql.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import {
  articlePublishers as pub,
  articleRules as rules,
  wallabagEntries as e,
  bookMetadata as m,
  bookAuthors as ba,
  authors as people,
  books,
} from '../../db/schema';
import { MetadataService } from '../metadata/metadata.service';
import { normalizeMetadataTextKeySql } from '../../common/utils/metadata-text-normalize.utils';
import type { ArticleMetadataDto } from './dto';
import type { StoredEntry } from './wallabag.repository';
type Db = NodePgDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
const key = (s: string) => s.toLowerCase().trim().replace(/\s+/g, ' ');
export function siteKeys(url: string | null | undefined) {
  if (!url || !URL.canParse(url)) return [];
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return [];
  const site = u.hostname.toLowerCase().replace(/^www\./, '');
  const prefix = u.pathname.split('/')[1];
  return prefix && prefix.length <= 200 ? [site + '/' + prefix + '/', site] : [site];
}
export function savedMetadata(row: Pick<StoredEntry, 'source' | 'savedHtml'>) {
  const $ = load(row.savedHtml || '');
  $('script,style,form,noscript,nav,svg,iframe').remove();
  const name = $('meta[property="og:site_name"]').attr('content')?.trim().slice(0, 500);
  const date = row.source?.publishedAt?.slice(0, 10);
  const valid = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
  const description = $('p').first().text().replace(/\s+/g, ' ').trim().slice(0, 2000);
  return {
    publishedDate: valid ? date : undefined,
    description: description || undefined,
    publication: name || row.source?.site?.trim().slice(0, 500),
    language: row.source?.language?.slice(0, 100),
  };
}
@Injectable()
export class ArticleMetadata {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly metadata: MetadataService,
    private readonly libraries: LibraryScopeService,
  ) {}
  private async publisher(tx: Tx, userId: number, name: string, aliases: string[] = []) {
    const [record] = await tx
      .insert(pub)
      .values({ userId, normalized: key(name), name, aliases: aliases.map(key).filter(Boolean) })
      .onConflictDoUpdate({
        target: [pub.userId, pub.normalized],
        set: {
          name: sql`${pub.name}`,
          ...(aliases.length ? { aliases: sql`array(select distinct unnest(${pub.aliases} || excluded.aliases))` } : {}),
        },
      })
      .returning();
    return record;
  }
  private async match(tx: Tx, row: StoredEntry, actor: RequestUser, publication?: string) {
    const patterns = siteKeys(row.source?.url);
    if (patterns.length) {
      const [hit] = await tx
        .select({ id: pub.id, name: pub.name })
        .from(rules)
        .innerJoin(pub, eq(pub.id, rules.publisherId))
        .where(and(eq(rules.userId, row.userId), eq(pub.userId, row.userId), inArray(rules.pattern, patterns)))
        .orderBy(desc(sql`length(${rules.pattern})`))
        .limit(1);
      if (hit) return hit;
    }
    if (!publication) return;
    const labels = [key(publication)];
    const hits = await tx
      .select()
      .from(pub)
      .where(and(eq(pub.userId, row.userId), or(inArray(pub.normalized, labels), arrayOverlaps(pub.aliases, labels))))
      .limit(2);
    if (hits.length === 1) return hits[0];
    if (hits.length || !publication.trim()) return;
    // Only exact publication names from visible books can become automatic matches.
    const ids = await this.libraries.visibleIds(actor, true);
    if (!ids.length) return;
    const matches = await tx
      .selectDistinct({ name: m.publisher })
      .from(m)
      .innerJoin(books, eq(books.id, m.bookId))
      .where(
        and(
          inArray(books.libraryId, ids),
          eq(books.status, 'present'),
          eq(normalizeMetadataTextKeySql(m.publisher), key(publication)),
          ...buildContentFilterClauses(actor.contentFilters, this.db),
        ),
      )
      .limit(2);
    const name = matches.length === 1 ? matches[0].name : null;
    if (name) return this.publisher(tx, row.userId, name);
  }
  async enrich(input: StoredEntry, actor: RequestUser) {
    const extra = savedMetadata(input);
    if (input.userId !== actor.id) throw new NotFoundException();
    return this.db.transaction(async (tx) => {
      const { bookId, userId } = input;
      const [row] = await tx
        .select()
        .from(e)
        .where(and(eq(e.userId, userId), eq(e.bookId, bookId), eq(e.claimToken, input.claimToken!)))
        .for('update');
      if (!row) throw new ConflictException();
      const [old] = await tx.select().from(m).where(eq(m.bookId, bookId)).for('update');
      if (!old) throw new NotFoundException();
      const unlocked = (field: string) => !old.lockedFields.includes(field);
      const found = unlocked('publisher') && !old.publisher ? await this.match(tx, row, actor, extra.publication) : undefined;
      const date = unlocked('publishedYear') && !old.publishedDate && !old.publishedYear ? extra.publishedDate : undefined;
      const [current] = await tx
        .update(m)
        .set({
          title: unlocked('title') ? row.title : undefined,
          language: unlocked('language') && !old.language ? extra.language : undefined,
          description: unlocked('description') && !old.description ? extra.description : undefined,
          publishedDate: date,
          publishedYear: date ? Number(date.slice(0, 4)) : undefined,
          publisher: found?.name,
          updatedAt: new Date(),
        })
        .where(eq(m.bookId, bookId))
        .returning();
      const names = (row.source?.authors ?? []).filter((n) => n.trim() && n.length <= 500).slice(0, 30);
      const linked = await tx
        .select({ name: people.name })
        .from(ba)
        .innerJoin(people, eq(people.id, ba.authorId))
        .where(eq(ba.bookId, bookId))
        .orderBy(ba.displayOrder);
      let ambiguous = false;
      if (names.length && unlocked('authors') && JSON.stringify(names.map(key)) !== JSON.stringify(linked.map((x) => key(x.name)))) {
        // An alternate sort name can be a byline, but only among profiles the owner can see.
        const labels = names.map(key);
        const matches = await tx
          .selectDistinct({ id: people.id, name: people.name, sort: people.sortName })
          .from(people)
          .innerJoin(ba, eq(people.id, ba.authorId))
          .innerJoin(books, eq(books.id, ba.bookId))
          .where(
            and(
              inArray(books.libraryId, await this.libraries.visibleIds(actor)),
              eq(books.status, 'present'),
              or(inArray(normalizeMetadataTextKeySql(people.name), labels), inArray(normalizeMetadataTextKeySql(people.sortName), labels)),
              ...buildContentFilterClauses(actor.contentFilters, this.db),
            ),
          )
          .limit(31);
        const canonical = names.map((name) => {
          const hits = matches.filter((x) => key(x.name) === key(name) || (x.sort && key(x.sort) === key(name)));
          if (hits.length > 1 || matches.length > 30) ambiguous = true;
          return hits.length === 1 ? hits[0].name : name;
        });
        if (!ambiguous && JSON.stringify(canonical.map(key)) !== JSON.stringify(linked.map((x) => key(x.name))))
          await this.metadata.replaceAuthors(
            bookId,
            canonical.map((name) => ({ name, sortName: null })),
            { executor: tx, emitEvent: false },
          );
      }
      await tx
        .update(e)
        .set({ publisherId: found?.id, suggestedPublisher: current.publisher ? null : (extra.publication ?? null), authorAmbiguous: ambiguous })
        .where(and(eq(e.userId, userId), eq(e.bookId, bookId)));
      const byline = await tx
        .select({ name: people.name })
        .from(ba)
        .innerJoin(people, eq(people.id, ba.authorId))
        .where(eq(ba.bookId, bookId))
        .orderBy(ba.displayOrder);
      return { ...current, byline: byline.map((x) => x.name) };
    });
  }
  async edit(userId: number, bookId: number, dto: ArticleMetadataDto) {
    await this.db.transaction(async (tx) => {
      const where = and(eq(e.userId, userId), eq(e.bookId, bookId));
      const [row] = await tx.select({ source: e.source }).from(e).where(where).for('update');
      if (!row) throw new NotFoundException();
      const [old] = await tx.select().from(m).where(eq(m.bookId, bookId)).for('update');
      const lockedFields = new Set(dto.lockedFields ?? old.lockedFields);
      const values: Partial<typeof m.$inferInsert> = {};
      for (const field of ['title', 'language', 'description', 'publishedDate', 'publisher'] as const) {
        const value = dto[field]?.trim();
        if (value === undefined || value === (old[field] ?? '')) continue;
        const lock = field === 'publishedDate' ? 'publishedYear' : field;
        if (old.lockedFields.includes(lock) && lockedFields.has(lock)) throw new ConflictException('Unlock ' + field + ' before editing');
        values[field] = value || null;
        if (field === 'publishedDate') values.publishedYear = Number(value.slice(0, 4));
        if (!dto.lockedFields || field === 'publisher' || field === 'title') lockedFields.add(lock);
      }
      if (dto.authors && (!old.lockedFields.includes('authors') || !lockedFields.has('authors'))) {
        await this.metadata.replaceAuthors(
          bookId,
          dto.authors.map((name) => ({ name, sortName: null })),
          { executor: tx, emitEvent: false },
        );
        lockedFields.add('authors');
      }
      const name = dto.publisher?.trim();
      const publisher = name ? await this.publisher(tx, userId, name, dto.aliases ?? []) : undefined;
      if (publisher && dto.rule && dto.rule !== 'once') {
        const patterns = siteKeys(row.source?.url);
        const pattern = dto.rule === 'site' ? patterns.at(-1) : patterns.length === 2 ? patterns[0] : undefined;
        if (!pattern) throw new BadRequestException('No matching site or path');
        await tx
          .insert(rules)
          .values({ pattern, userId, publisherId: publisher.id })
          .onConflictDoUpdate({ target: [rules.userId, rules.pattern], set: { publisherId: publisher.id } });
      }
      await tx
        .update(m)
        .set({ ...values, lockedFields: [...lockedFields] })
        .where(eq(m.bookId, bookId));
      await tx.update(books).set({ updatedAt: new Date() }).where(eq(books.id, bookId));
      await tx
        .update(e)
        .set({
          publisherId: dto.publisher === undefined ? undefined : (publisher?.id ?? null),
          suggestedPublisher: publisher ? null : undefined,
          authorAmbiguous: dto.authors ? false : undefined,
          revision: sql`${e.revision}+1`,
          job: 'queued',
          claimToken: null,
          nextRun: new Date(),
          attempts: 0,
          staged: null,
        })
        .where(where);
    });
  }
}
