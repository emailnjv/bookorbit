import { VOCABULARY_DEFAULTS } from '@bookorbit/types';
import { VocabularySettingsDto } from './dto/vocabulary-settings.dto';
import { VocabularyVaultService } from './vocabulary-vault.service';
import { VocabularySyncService } from './vocabulary-sync.service';
import { VocabularySyncController } from './vocabulary-sync.controller';
import { VocabularySyncDto, VocabularyStatusDto } from './dto/vocabulary.dto';
import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { eq, inArray } from 'drizzle-orm';
import { Pool } from 'pg';
import { it, expect, describe, vi } from 'vitest';
import { Permission, type VocabularyJob } from '@bookorbit/types';
import { appConfig } from '../../config/config';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import type { RequestUser } from '../../common/types/request-user';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import { VocabularyWidgetsService } from './vocabulary-widgets.service';
import { VocabularyWidgetsDto, VocabularyRunDto, VocabularyBatchDto, VocabularyCompleteDto } from '../koreader/dto/koreader-vocabulary.dto';
import { VocabularyImportService } from './vocabulary-import.service';
import { VocabularyJobs } from './vocabulary-jobs.service';
import { VocabularyService } from './vocabulary.service';
import { VocabularyRepository } from './vocabulary.repository';
import { VocabularyDictionaryService } from './vocabulary-dictionary.service';
import { VocabularyController } from './vocabulary.controller';
import { VocabularyEditDto, VocabularyQueryDto, SelectionDto, ExportDto } from './dto/vocabulary.dto';
import { exportRecord } from './vocabulary-export';

const device = { deviceId: 'tester_01', deviceModel: 'Reader', pluginVersion: '2.7.4' };
const start = { ...device, schemaVersion: 1 as const, runId: randomUUID(), consent: true, context: true, counters: false };
const batch = {
  ...device,
  sequence: 1,
  rows: [
    { word: 'café', before: 'private', sourceTitle: 'Fixture' },
    { word: 'Café', sourceTitle: 'Lost' },
  ],
};
const finish = { ...device, sequence: 1, clean: true, confirmDrop: false };
const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
const parse = (metatype: new () => unknown, value: unknown) => pipe.transform(value, { type: 'body', metatype });
describe('Vocabulary contracts', () => {
  it('validates bounded read-only sync inputs', async () => {
    const id = randomUUID();
    expect(await parse(VocabularySyncDto, { ids: id, books: '1,2', context: 'false', limit: '25' })).toMatchObject({
      ids: [id],
      books: ['1', '2'],
      context: false,
      limit: 25,
    });
    await expect(parse(VocabularyStatusDto, {})).rejects.toThrow();
    await expect(parse(VocabularyStatusDto, { ids: 'bad' })).rejects.toThrow();
    await expect(parse(VocabularySyncDto, { limit: 101 })).rejects.toThrow();
    await expect(parse(VocabularySyncDto, { accountId: 5 })).rejects.toThrow();
  });
  it('accepts the device and browser payloads and denies undeclared data', async () => {
    for (const [type, value] of [
      [
        VocabularyWidgetsDto,
        {
          ...device,
          schemaVersion: 1,
          inbox: true,
          languages: true,
          monthStart: 1672531200,
          lists: [{ kind: 'tag', value: 'drink', seed: '2026-01-02', page: 0, notes: false }],
        },
      ],
      [VocabularySettingsDto, VOCABULARY_DEFAULTS],
      [VocabularyRunDto, { ...start, policyVersion: 3, titles: false, dates: true }],
      [VocabularyRunDto, start],
      [VocabularyEditDto, { revision: 1, meanings: [{ text: 'river edge', provider: 'Fixture', primary: true }] }],
      [VocabularyBatchDto, batch],
      [VocabularyCompleteDto, finish],
      [VocabularyEditDto, { revision: 1, notes: 'hello' }],
      [SelectionDto, { filter: { favorite: true } }],
      [ExportDto, { selectionId: randomUUID(), format: 'json', notes: false, context: false }],
    ] as const) {
      await expect(parse(type, value)).resolves.toMatchObject(value);
      await expect(parse(type, { ...value, userId: 11 })).rejects.toThrow();
    }
    await expect(parse(VocabularySettingsDto, { ...VOCABULARY_DEFAULTS, defaultLanguage: 'invalid language' })).rejects.toThrow();
    await expect(parse(VocabularySettingsDto, { ...VOCABULARY_DEFAULTS, disabled: ['https://untrusted.example'] })).rejects.toThrow();
    await expect(parse(VocabularyQueryDto, { archived: 'false', bookId: '7' })).resolves.toMatchObject({ archived: false, bookId: 7 });
    await expect(parse(VocabularyBatchDto, { ...batch, rows: [{ word: 'x', due: 1 }] })).rejects.toThrow();
    await expect(parse(VocabularyEditDto, { revision: 1, term: null })).rejects.toThrow();
    for (const lists of [
      [{ kind: 'favorite', userId: 7 }],
      [{ kind: 'favorite', page: -1 }],
      [{ kind: 'due' }],
      Array(9).fill({ kind: 'favorite' }),
    ]) {
      await expect(parse(VocabularyWidgetsDto, { ...device, schemaVersion: 1, lists })).rejects.toThrow();
    }
  });
  it('escapes spreadsheet formulas, delimiters and embedded Markdown', () => {
    const entry = {
      term: '=1+1',
      id: randomUUID(),
      tags: ['a,b'],
      definition: '<x>\n"quote"',
      language: '',
      notes: 'secret',
      provider: '',
      revision: 1,
      favorite: false,
      archived: false,
      firstSeenAt: '',
      updatedAt: '',
      sources: [],
    } as Parameters<typeof exportRecord>[0];
    const opts = { notes: false, context: false };
    expect(exportRecord(entry, { ...opts, format: 'csv' }, true)).toContain("'=1+1");
    expect(exportRecord(entry, { ...opts, format: 'csv' }, true)).toContain('"a,b"');
    expect(exportRecord(entry, { ...opts, format: 'markdown' }, true)).toContain('\\<x\\>');
    expect(exportRecord(entry, { ...opts, format: 'tsv' }, true)).not.toContain('secret');
  });
});
const url = process.env.VOCABULARY_TEST_URL;
it.skipIf(!url)(
  'imports, reconciles, filters and exports private vocabulary in PostgreSQL',
  async () => {
    const pool = new Pool({ connectionString: url });
    const db = drizzle(pool, { schema });
    const owners = await db
      .insert(schema.users)
      .values([1, 2].map(() => ({ name: 'Test', username: randomUUID(), passwordHash: 'test' })))
      .returning();
    const [user, other] = owners.map(
      (row) => ({ ...row, permissions: [Permission.KoreaderSync, Permission.Vocabulary], contentFilters: undefined }) as unknown as RequestUser,
    );
    const [library] = await db.insert(schema.libraries).values({ name: randomUUID() }).returning();
    let visible = [library.id];
    const module = await Test.createTestingModule({
      controllers: [VocabularyController, VocabularySyncController],
      providers: [
        VocabularySyncService,
        VocabularyVaultService,
        VocabularyService,
        VocabularyImportService,
        VocabularyWidgetsService,
        VocabularyRepository,
        VocabularyJobs,
        { provide: VocabularyDictionaryService, useValue: { noticesFor: vi.fn().mockResolvedValue([]) } },
        { provide: DB, useValue: db },
        { provide: appConfig.KEY, useValue: { vocabularyTools: true } },
        { provide: LibraryScopeService, useValue: { visibleIds: () => visible } },
      ],
    }).compile();
    const api = module.get(VocabularyController),
      sync = module.get(VocabularyImportService);
    try {
      const [folder] = await db.insert(schema.libraryFolders).values({ libraryId: library.id, path: randomUUID() }).returning();
      const [book] = await db.insert(schema.books).values({ libraryId: library.id, libraryFolderId: folder.id, folderPath: folder.path }).returning();
      await db.insert(schema.bookMetadata).values({ bookId: book.id, title: 'Fixture' });
      await expect(sync.start({ ...user, permissions: [Permission.KoreaderSync] }, start)).rejects.toThrow();
      await expect(sync.start(user, { ...start, consent: false })).rejects.toThrow();
      const { generation: g } = await sync.start(user, start);
      const ack = await sync.batch(user, g, batch);
      expect(ack.inserted).toBe(2);
      expect(await sync.batch(user, g, { ...batch, deviceTime: 'changed' } as typeof batch)).toEqual(ack);
      await expect(sync.batch(user, g, { ...batch, rows: batch.rows.slice(1) })).rejects.toThrow();
      await sync.finish(user, g, finish);
      const page = await api.list(user, { limit: 1 });
      expect((await api.list(user, { cursor: page.nextCursor! })).items).toHaveLength(1);
      expect((await api.list(other, {})).items).toHaveLength(0);
      const entry = (await api.list(user, { issue: 'context' })).items[0];
      await expect(api.detail(other, entry.id)).rejects.toThrow();
      expect((await api.detail(user, entry.id)).sources[0].candidates?.[0].bookId).toBe(book.id);
      const edit = {
        revision: entry.revision,
        definition: 'coffee',
        favorite: true,
        tags: ['drink'],
        notes: 'private',
        sourceId: entry.sources[0].id,
        bookId: book.id,
      };
      await api.edit(user, entry.id, edit);
      const read = module.get(VocabularySyncController);
      const first = await read.entries(user, { summary: true, limit: 1 });
      const observed = first.entries[0].firstSeenAt.slice(0, 10);
      const summary = await read.day({ ...user, settings: { ...user.settings, timezone: 'UTC' } }, { day: observed });
      expect(Object.keys(summary).sort()).toEqual(['count', 'day', 'timezone']);
      expect(summary.count).toBeGreaterThan(0);
      expect((await read.day(other, { day: observed })).count).toBe(0);
      const second = await read.entries(user, { cursor: first.nextCursor!, limit: 1 });
      expect(second.nextCursor).toBeNull();
      expect(first.entries[0].entryId).not.toBe(second.entries[0].entryId);
      expect(first.entries[0]).not.toHaveProperty('definition');
      const ids = [entry.id];
      expect(await read.status(other, { ids })).toMatchObject({ entries: [{ state: 'unavailable' }] });
      expect(JSON.stringify(await read.entries(user, { ids }))).not.toContain('private');
      expect(
        (
          await read.entries(user, {
            books: [String(book.id)],
            devices: [device.deviceId],
            passage: true,
            notes: true,
            context: true,
            tags: ['drink'],
          })
        ).entries,
      ).toMatchObject([{ entryId: entry.id, notes: 'private', sources: [{ before: 'private', hasContext: true }] }]);
      expect((await read.entries(user, { excludeTags: ['drink'], passage: true })).entries).toEqual([]);
      const orphan = [...first.entries, ...second.entries].find((row) => row.entryId !== entry.id)!.entryId;
      const widgets = module.get(VocabularyWidgetsService);
      const panels = {
        schemaVersion: 1 as const,
        inbox: true,
        languages: true,
        monthStart: 0,
        lists: [
          { kind: 'favorite' as const, seed: '2026-01-02' },
          { kind: 'tag' as const, value: 'drink', notes: true },
          { kind: 'context' as const },
          { kind: 'book' as const, value: 'Fixture' },
        ],
      };
      const data = await widgets.read(user, panels);
      expect(data.inbox).toEqual({ any: 2, undefined: 1, unmatched: 1, unknown: 2, duplicates: 2 });
      expect(data.languages).toEqual([{ language: '', count: 2, defined: 1, added: 2 }]);
      expect(data.lists.map((list) => list.total)).toEqual([1, 1, 1, 1]);
      expect(data.lists[0].rows[0]).toMatchObject({ word: 'café', definition: 'coffee', bookId: book.id });
      expect(JSON.stringify(data.lists[0])).not.toContain('private');
      expect(data.lists[1].rows[0].notes).toBe('private');
      expect(data.lists[2].rows[0].before).toBe('private');
      expect((await widgets.read(other, panels)).lists[0].rows).toHaveLength(0);
      await expect(widgets.read({ ...user, permissions: [Permission.KoreaderSync] }, panels)).rejects.toThrow();
      await expect(api.edit(user, entry.id, edit)).rejects.toThrow();
      const { generation: g2 } = await sync.start(user, { ...start, runId: randomUUID() });
      await expect(sync.batch(user, g, batch)).rejects.toThrow();
      expect(await sync.batch(user, g2, batch)).toMatchObject({ inserted: 0, updated: 0 });
      const update = { ...batch, sequence: 2, rows: [{ ...batch.rows[0], sourceTitle: 'New title' }], missing: ['Café'] };
      await sync.batch(user, g2, update);
      await expect(sync.finish(user, g2, { ...finish, sequence: 2 })).rejects.toThrow();
      await sync.finish(user, g2, { ...finish, sequence: 2, confirmDrop: true });
      const { generation: next } = await sync.start(user, { ...start, runId: randomUUID() });
      const partial = await sync.batch(user, next, { ...device, sequence: 1, rows: [{ word: 'café' }] });
      expect(partial.updated).toBe(0);
      await sync.finish(user, next, finish);
      const stats = await api.stats(user, { timezone: 'Australia/Sydney', grain: 'week' });
      expect(stats).toMatchObject({ total: 2, matched: 1, defined: 1, missing: 1, context: 1, duplicates: 2 });
      expect(stats.groups.tags[0].count).toBe(1);
      expect(
        (await api.stats(user, { issue: 'duplicates', also: ['defined'], tag: 'drink', bookId: book.id, deviceId: device.deviceId })).total,
      ).toBe(1);
      const settings = module.get(appConfig.KEY);
      settings.vocabularyTools = false;
      await expect(api.stats(user, {})).rejects.toThrow();
      await expect(api.select(user, { filter: {} })).rejects.toThrow();
      expect((await api.info(user, {})).toolsEnabled).toBe(false);
      settings.vocabularyTools = true;
      const filter = { tag: 'drink' };
      const selected = await api.select(user, { filter });
      expect(selected.total).toBe(1);
      const wait = async (job: VocabularyJob) => {
        for (let i = 0; i < 100 && job.state === 'running'; i++) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          job = job.format ? await api.exportStatus(user, job.id) : await api.bulkStatus(user, job.id);
        }
        expect(job.state).toBe('ready');
        return job;
      };
      const job = await wait(await api.export(user, { selectionId: selected.id, notes: false, context: false, format: 'json' }));
      const jobs = module.get(VocabularyJobs);
      await expect(jobs.download(other, job.id)).rejects.toThrow();
      const { stream } = await jobs.download(user, job.id);
      let body = '';
      stream.setEncoding('utf8');
      for await (const chunk of stream) body += chunk;
      expect(body).not.toContain('private');
      expect(JSON.parse(body).entries).toMatchObject([
        {
          entryId: entry.id,
          definition: 'coffee',
          meanings: [{ text: 'coffee', primary: true }],
          sources: [{ bookId: book.id, sourceTitle: 'New title' }],
        },
      ]);
      visible = [];
      expect((await read.status(user, { ids })).entries[0].state).toBe('unavailable');
      expect((await read.entries(user, { ids })).entries).toEqual([]);
      expect((await widgets.read(user, panels)).lists.map((list) => list.total)).toEqual([0, 0, 0, 0]);
      await expect(jobs.download(user, job.id)).rejects.toThrow();
      expect((await api.list(user, filter)).items).toHaveLength(0);
      visible = [library.id];
      expect((await api.exportStatus(user, job.id)).state).toBe('canceled');
      const action = { selectionId: selected.id, action: 'tag' as const, value: 'new', requestId: randomUUID() };
      const result = await wait(await api.bulk(user, action));
      expect((await api.bulk(user, action)).id).toBe(result.id);
      expect((await api.detail(user, entry.id)).tags).toContain('new');
      expect((await wait(await api.bulk(user, { ...action, action: 'archive', requestId: randomUUID() }))).skipped).toBe(1);
      await api.context(user, device);
      expect((await api.detail(user, entry.id)).sources[0].before).toBeNull();
      await expect(sync.start(user, { ...start, consent: false, runId: randomUUID() })).rejects.toThrow();
      expect((await read.entries(user, { ids })).entries[0].sources[0].contextCleared).toBe(true);
      await api.remove(user, device);
      expect((await read.status(user, { ids: [orphan, entry.id] })).entries).toMatchObject([{ state: 'removed' }, { state: 'active' }]);
      expect((await read.status(other, { ids: [orphan] })).entries[0].state).toBe('unavailable');
      expect((await api.detail(user, entry.id)).definition).toBe('coffee');
      const rows = Array.from({ length: 100 }, (_, i) => ({ word: 'term-' + i, sourceTitle: 'Fixture' }));
      async function upload(deviceId: string, entries: typeof rows) {
        const { generation } = await sync.start(other, { ...start, deviceId, runId: randomUUID() });
        const counts = await sync.batch(other, generation, { deviceId, sequence: 1, rows: entries });
        await sync.finish(other, generation, { ...finish, deviceId });
        return counts;
      }
      await upload('reader1', rows);
      await upload('reader2', rows.slice(0, 10));
      const originals = (await api.list(other, { deviceId: 'reader1', limit: 100 })).items;
      const copies = (await api.list(other, { deviceId: 'reader2' })).items;
      for (const item of copies) {
        const original = originals.find((o) => o.term === item.term)!;
        await api.edit(other, item.id, { revision: item.revision, sourceId: item.sources[0].id, targetId: original.id });
      }
      expect((await api.stats(other, {})).total).toBe(100);
      const five = await api.select(other, { filter: { ids: originals.filter((o) => Number(o.term.slice(5)) >= 95).map((o) => o.id) } });
      const archive = await api.bulk(other, { selectionId: five.id, action: 'archive', requestId: randomUUID() });
      const waitOther = async (j: VocabularyJob) => {
        for (let i = 0; i < 100 && j.state === 'running'; i++) {
          await new Promise((resolve) => setTimeout(resolve, 15));
          j = j.format ? await api.exportStatus(other, j.id) : await api.bulkStatus(other, j.id);
        }
        expect(j.state).toBe('ready');
      };
      await waitOther(archive);
      expect((await read.entries(other, { state: 'archived' })).entries).toHaveLength(5 + copies.length);
      expect((await api.list(other, { limit: 100 })).items).toHaveLength(95);
      const overview = await api.stats(other, {});
      expect((await api.info(other, {})).total).toBe(95);
      expect(overview.total).toBe(95);
      expect(overview.groups.devices.map((g) => g.count)).toEqual([95, 10]);
      const all = await api.select(other, { filter: {} });
      const matches = await api.bulk(other, { selectionId: all.id, action: 'match', requestId: randomUUID() });
      await waitOther(matches);
      expect((await api.stats(other, {})).matched).toBe(95);
      expect(await upload('reader1', rows)).toMatchObject({ inserted: 0, updated: 0 });
      const exportAll = await api.export(other, {
        selectionId: (await api.select(other, { filter: {} })).id,
        notes: false,
        context: false,
        format: 'json',
      });
      await waitOther(exportAll);
      const download = await jobs.download(other, exportAll.id);
      let json = '';
      download.stream.setEncoding('utf8');
      for await (const part of download.stream) json += part;
      const records = JSON.parse(json).entries as { entryId: string; sources: unknown[] }[];
      expect(new Set(records.map((row) => row.entryId)).size).toBe(95);
      expect(records.flatMap((row) => row.sources)).toHaveLength(105);
      await api.exportCancel(other, exportAll.id);
      const cancel = await api.export(other, {
        selectionId: (await api.select(other, { filter: {} })).id,
        notes: true,
        context: true,
        format: 'csv',
      });
      await api.exportCancel(other, cancel.id);
      expect((await api.exportStatus(other, cancel.id)).state).toBe('canceled');
      await expect(jobs.download(other, cancel.id)).rejects.toThrow();
    } finally {
      await db.delete(schema.users).where(
        inArray(
          schema.users.id,
          owners.map((o) => o.id),
        ),
      );
      await db.delete(schema.libraries).where(eq(schema.libraries.id, library.id));
      await module.close();
      await pool.end();
    }
  },
  20000,
);
