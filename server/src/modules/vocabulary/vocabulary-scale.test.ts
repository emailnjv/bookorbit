import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { desc, sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { it, expect } from 'vitest';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { vocabularyEntries as entries } from '../../db/schema';
import { appConfig } from '../../config/config';
import type { RequestUser } from '../../common/types/request-user';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { VocabularyWidgetsService } from './vocabulary-widgets.service';
import { VocabularyRepository } from './vocabulary.repository';

const url = process.env.VOCABULARY_SCALE_URL;
it.skipIf(!url)(
  'checks list plans and breakdowns for a large library on a disposable database',
  async () => {
    const pool = new Pool({ connectionString: url });
    const db = drizzle(pool, { schema });
    try {
      await db.transaction(async (tx) => {
        const [owner] = await tx.insert(schema.users).values({ name: 'Fixture', username: randomUUID(), passwordHash: 'test' }).returning();
        const [library] = await tx.insert(schema.libraries).values({ name: randomUUID() }).returning();
        const [folder] = await tx.insert(schema.libraryFolders).values({ libraryId: library.id, path: randomUUID() }).returning();
        await tx.execute(sql`with inserted as (
 insert into books(library_id,library_folder_id,folder_path)
 select ${library.id},${folder.id},'/fixture/'||n from generate_series(1,20000) n returning id,folder_path
 ) insert into book_metadata(book_id,title) select id,folder_path from inserted`);
        await tx.execute(sql`with inserted as (
 insert into vocabulary_entries(user_id,term,search_form)
 select ${owner.id},'word-'||n,'word-'||n from generate_series(1,50000) n returning id,term
 ) insert into vocabulary_sources(user_id,entry_id,word,device_id,source_title)
 select ${owner.id},id,term,'test','/fixture/'||(substring(term from 6)::integer%20000+1) from inserted`);
        await tx.execute(sql`analyze book_metadata, books, vocabulary_entries, vocabulary_sources`);
        const module = await Test.createTestingModule({
          providers: [
            VocabularyRepository,
            VocabularyWidgetsService,
            { provide: appConfig.KEY, useValue: { vocabularyTools: true } },
            { provide: DB, useValue: tx },
            { provide: LibraryScopeService, useValue: { visibleIds: () => [library.id] } },
          ],
        }).compile();
        const repo = module.get(VocabularyRepository);
        const access = await repo.access({ ...owner, isSuperuser: true } as unknown as RequestUser);
        for (const filter of [{}, { q: 'word-49999' }]) {
          const list = tx
            .select({ id: entries.id })
            .from(entries)
            .where(repo.where(access, filter))
            .orderBy(desc(entries.firstSeenAt), desc(entries.id))
            .limit(41);
          const plan = await tx.execute(sql`explain (analyze,buffers) ${list}`);
          console.info(
            plan.rows
              .map((r) => String(r['QUERY PLAN']))
              .filter((line) => /Execution Time|vocab_.*idx|Seq Scan/.test(line))
              .join('\n'),
          );
        }
        const started = Date.now();
        const stats = await repo.stats(access, {});
        console.info('Overview time (ms)', Date.now() - started);
        expect(stats.total).toBe(50000);
        expect(stats.ambiguous).toBe(0);
        expect((await repo.list(access, { q: 'word-49999' })).items).toHaveLength(1);
        const widgets = module.get(VocabularyWidgetsService);
        const startedWidgets = Date.now();
        const dashboard = await widgets.read({ ...owner, isSuperuser: true, permissions: [] } as unknown as RequestUser, {
          schemaVersion: 1,
          inbox: true,
          languages: true,
          lists: [
            { kind: 'unknown', seed: '2026-03-09' },
            { kind: 'unknown', seed: '2026-03-09', page: 1 },
            { kind: 'book', value: '/fixture/2' },
          ],
        });
        console.info('Vocabulary dashboard time (ms)', Date.now() - startedWidgets);
        expect(dashboard.inbox?.any).toBe(50000);
        expect(dashboard.languages?.[0].count).toBe(50000);
        expect(dashboard.lists.map((page) => page.rows.length)).toEqual([6, 6, 3]);
        expect(new Set(dashboard.lists.slice(0, 2).flatMap((page) => page.rows.map((row) => row.word))).size).toBe(12);
        await module.close();
        tx.rollback();
      });
    } catch (err) {
      if (!(err instanceof Error && err.name === 'DrizzleError' && err.message === 'Rollback')) throw err;
    } finally {
      await pool.end();
    }
  },
  120000,
);
