import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Permission, type ArticleEvidence } from '@bookorbit/types';
import { and, asc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { apiKeyCredentialOf, type RequestUser } from '../../../common/types/request-user';
import { buildContentFilterClauses } from '../../../common/utils/content-filter-sql.utils';
import { normalizeMetadataTextKeySql } from '../../../common/utils/metadata-text-normalize.utils';
import { LibraryScopeService } from '../../../common/library-scope/library-scope.service';
import { DB } from '../../../db';
import * as schema from '../../../db/schema';
import {
  articleDetections as d,
  wallabagEntries as e,
  bookAuthors,
  authors,
  books,
  bookFiles,
  bookMetadata as m,
  wallabagConnections as c,
  aiJobs,
} from '../../../db/schema';
import { MetadataService } from '../../metadata/metadata.service';
import { UserService } from '../../user/user.service';
import { detectorVersion } from './byline';

type Db = NodePgDatabase<typeof schema>;
export const featureId = 'article-author';
export const eligible = (u: RequestUser | null): u is RequestUser =>
  !!u?.active && !apiKeyCredentialOf(u) && (u.isSuperuser || u.permissions.includes(Permission.WallabagSync));

@Injectable()
export class DetectionRepository {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly users: UserService,
    private readonly metadata: MetadataService,
    private readonly libraries: LibraryScopeService,
  ) {}
  async owner(id: number) {
    const u = await this.users.findByIdWithPermissions(id);
    if (!eligible(u)) throw new ForbiddenException();
    return u;
  }
  private async visible(u: RequestUser) {
    if (!eligible(u)) throw new ForbiddenException();
    return and(
      eq(e.userId, u.id),
      sql`exists(select 1 from ${c} where ${c.userId}=${e.userId} and ${c.libraryId}=${books.libraryId})`,
      inArray(books.libraryId, await this.libraries.visibleIds(u)),
      sql`not exists(select 1 from ${bookAuthors} where ${bookAuthors.bookId}=${e.bookId})`,
      sql`coalesce(jsonb_array_length(${e.source}->'authors'),0)=0`,
      sql`not ('authors'=any(${m.lockedFields}))`,
      ...(u.isSuperuser ? [] : buildContentFilterClauses(u.contentFilters, this.db)),
    );
  }
  async missing(u: RequestUser, bookId: number, tx: Pick<Db, 'select'> = this.db) {
    const [row] = await tx
      .select({ digest: e.digest, html: e.savedHtml, source: e.source, path: bookFiles.absolutePath, locks: m.lockedFields })
      .from(e)
      .innerJoin(books, eq(e.bookId, books.id))
      .innerJoin(m, eq(m.bookId, e.bookId))
      .leftJoin(bookFiles, and(eq(bookFiles.id, books.primaryFileId), eq(bookFiles.bookId, e.bookId)))
      .where(and(eq(e.bookId, bookId), await this.visible(u)));
    return row;
  }
  async batch(u: RequestUser, after: number) {
    const outdated = and(
      eq(d.state, 'unknown'),
      sql`${d.evidence}->>'source' = 'saved' and coalesce((${d.evidence}->>'detectorVersion')::integer, 1) < ${detectorVersion}`,
    );
    return this.db
      .select({ id: e.bookId })
      .from(e)
      .innerJoin(books, eq(e.bookId, books.id))
      .innerJoin(m, eq(m.bookId, e.bookId))
      .leftJoin(d, and(eq(d.bookId, e.bookId), eq(d.userId, u.id)))
      .where(and(gt(e.bookId, after), await this.visible(u), or(isNull(d.key), sql`${d.digest}<>${e.digest}`, eq(d.state, 'queued'), outdated)))
      .orderBy(asc(e.bookId))
      .limit(8);
  }
  async record(userId: number, bookId: number) {
    const [row] = await this.db
      .select()
      .from(d)
      .where(and(eq(d.userId, userId), eq(d.bookId, bookId)));
    return row;
  }
  async put(u: RequestUser, bookId: number, digest: string, key: string, evidence: ArticleEvidence, manual: boolean) {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, u.id, bookId);
      if ((await this.missing(u, bookId, tx))?.digest !== digest) return false;
      const [old] = await tx
        .select()
        .from(d)
        .where(and(eq(d.userId, u.id), eq(d.bookId, bookId)));
      const outdated = old?.state === 'unknown' && old.evidence.source === evidence.source && (old.evidence.detectorVersion ?? 1) < detectorVersion;
      if (old && !outdated && (old.state === 'approved' || old.key === key || (!manual && old.digest === digest))) {
        if (old.key === key && old.digest !== digest)
          await tx
            .update(d)
            .set({ digest })
            .where(and(eq(d.userId, u.id), eq(d.bookId, bookId)));
        return old.key === key && old.state === 'queued';
      }
      const row: typeof d.$inferInsert = {
        bookId,
        userId: u.id,
        digest,
        key,
        evidence,
        names: [],
        credit: null,
        updated: new Date(),
        state: evidence.excerpts.length || evidence.crop ? 'queued' : 'unknown',
      };
      await tx
        .insert(d)
        .values(row)
        .onConflictDoUpdate({ target: d.bookId, set: row, setWhere: eq(d.userId, u.id) });
      return row.state === 'queued';
    });
  }
  private async lock(tx: Pick<Db, 'select'>, userId: number, bookId: number) {
    await tx
      .select({ id: e.bookId })
      .from(e)
      .where(and(eq(e.userId, userId), eq(e.bookId, bookId)))
      .for('update');
    await tx
      .select({ id: m.bookId })
      .from(m)
      .innerJoin(e, eq(m.bookId, e.bookId))
      .where(and(eq(e.userId, userId), eq(e.bookId, bookId)))
      .for('update');
  }
  async finish(u: RequestUser, bookId: number, key: string, names: string[], credit: string | null) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx, u.id, bookId);
      const article = await this.missing(u, bookId, tx);
      if (!article) return;
      await tx
        .update(d)
        .set({ names, credit, state: names.length ? 'review' : 'unknown', updated: new Date() })
        .where(and(eq(d.userId, u.id), eq(d.bookId, bookId), eq(d.digest, article.digest), eq(d.key, key), eq(d.state, 'queued')));
    });
  }
  async review(u: RequestUser, bookId: number, key: string, names: string[] | null) {
    await this.db.transaction(async (tx) => {
      await this.lock(tx, u.id, bookId);
      const article = await this.missing(u, bookId, tx);
      if (!article) throw new ConflictException('The article changed or already has an author.');
      const [decision] = await tx
        .update(d)
        .set({ state: names ? 'approved' : 'rejected', updated: new Date(), ...(names ? { names } : {}) })
        .where(and(eq(d.userId, u.id), eq(d.bookId, bookId), eq(d.digest, article.digest), eq(d.key, key), inArray(d.state, ['review', 'unknown'])))
        .returning({ id: d.bookId });
      if (!decision) throw new ConflictException('Reload this suggestion before reviewing it.');
      if (!names) return;
      await this.metadata.replaceAuthors(
        bookId,
        names.map((name) => ({ name, sortName: null })),
        { executor: tx, emitEvent: false },
      );
      await tx
        .update(m)
        .set({ lockedFields: [...article.locks, 'authors'], updatedAt: new Date() })
        .where(eq(m.bookId, bookId));
      await tx
        .update(e)
        .set({ job: 'queued', nextRun: new Date(), claimToken: null, staged: null, attempts: 0, revision: sql`${e.revision}+1` })
        .where(and(eq(e.bookId, bookId), eq(e.userId, u.id)));
    });
  }
  async list(u: RequestUser, after: number, bookId?: number) {
    const rows = await this.db
      .select({
        bookId: d.bookId,
        title: e.title,
        key: d.key,
        state: d.state,
        names: d.names,
        credit: d.credit,
        evidence: d.evidence,
        reason: sql<
          string | null
        >`(select coalesce(${aiJobs.reason},${aiJobs.status}) from ${aiJobs} where ${aiJobs.feature}=${featureId} and ${aiJobs.requestedBy}=${u.id} and ${aiJobs.subjectKey}=${d.key} order by ${aiJobs.createdAt} desc limit 1)`,
      })
      .from(e)
      .innerJoin(books, eq(books.id, e.bookId))
      .innerJoin(m, eq(m.bookId, e.bookId))
      .innerJoin(d, and(eq(d.bookId, e.bookId), eq(d.userId, u.id), eq(d.digest, e.digest)))
      .where(and(await this.visible(u), bookId ? eq(e.bookId, bookId) : gt(e.bookId, after), inArray(d.state, ['review', 'queued', 'unknown'])))
      .orderBy(asc(e.bookId))
      .limit(11);
    const keys = rows.flatMap((r) => r.names.map((n) => n.toLowerCase()));
    const profiles = keys.length
      ? await this.db
          .selectDistinct({ id: authors.id, name: authors.name })
          .from(authors)
          .innerJoin(bookAuthors, eq(bookAuthors.authorId, authors.id))
          .innerJoin(books, eq(books.id, bookAuthors.bookId))
          .where(
            and(
              inArray(books.libraryId, await this.libraries.visibleIds(u)),
              inArray(normalizeMetadataTextKeySql(authors.name), keys),
              ...(u.isSuperuser ? [] : buildContentFilterClauses(u.contentFilters, this.db)),
            ),
          )
          .limit(100)
      : [];
    return {
      more: rows.length > 10,
      items: rows.slice(0, 10).map((row) => ({
        ...row,
        reason: row.state === 'queued' ? row.reason : null,
        matches: profiles.filter((a) => row.names.some((n) => a.name.toLowerCase() === n.toLowerCase())),
      })),
    };
  }
}
