import { ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js';
import * as network from '../../common/utils/safe-fetch';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { drizzle } from 'drizzle-orm/node-postgres';
import { inArray, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { Pool } from 'pg';
import { it, expect, vi, afterEach } from 'vitest';
import { Permission, VOCABULARY_DEFAULTS as defaults } from '@bookorbit/types';
import { appConfig, storageConfig } from '../../config/config';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { LibraryScopeService } from '../../common/library-scope/library-scope.service';
import type { RequestUser } from '../../common/types/request-user';
import { AuthService } from '../auth/auth.service';
import { AiClient } from '../ai/ai-client.service';
import { AiLedgerRepository } from '../ai/ai-ledger.repository';
import { AiSettingsService } from '../ai/ai-settings.service';
import { VocabularyVaultService } from './vocabulary-vault.service';
import { VocabularyRepository } from './vocabulary.repository';
import { VocabularyJobs } from './vocabulary-jobs.service';
import { VocabularyService } from './vocabulary.service';
import { VocabularyAiService, nextReset } from './vocabulary-ai.service';
import { onlineMeanings } from './online-dictionaries';
import { VocabularyDictionaryService } from './vocabulary-dictionary.service';
import { VocabularyImportService } from './vocabulary-import.service';
import { VocabularyProcessingService, selectMeanings } from './vocabulary-processing.service';
import { VocabularySettingsController } from './vocabulary-settings.controller';
import { aiMonthKey } from '../ai/ai-month';

afterEach(() => vi.unstubAllGlobals());
const options = { ...defaults, aiPassages: true };
const senses = ['river edge', 'financial institution'].map((text, i) => ({ text, primary: i === 0, provider: 'Test' }));
it('uses only a valid one-based choice and checks consent, caps and retries', async () => {
  const choice = { model: 'local', connectionId: 1, prices: null as null | { input: number; output: number } };
  const complete = vi.fn(async ({ beforeSend }: { beforeSend: () => Promise<void> }) => {
    await beforeSend();
    return { text: '2' };
  });
  const readerSpend = vi.fn().mockResolvedValue({ requests: 0, costMicros: 0 });
  const module = await Test.createTestingModule({
    providers: [
      VocabularyAiService,
      { provide: AiClient, useValue: { resolveSlot: () => Promise.resolve(choice), complete } },
      { provide: AiLedgerRepository, useValue: { readerSpend } },
      { provide: AiSettingsService, useValue: { snapshot: () => Promise.resolve({ features: { vocabulary: { enabled: true } } }) } },
    ],
  }).compile();
  const ai = module.get(VocabularyAiService);
  const authorized = vi.fn().mockResolvedValue(true);
  const run = () => ai.choose(1, options, 'bank', 'en', 'withdraw cash', senses, authorized);
  expect((await ai.choose(1, defaults, 'bank', 'en', 'cash', senses, authorized)).index).toBe(-1);
  await ai.choose(1, options, 'bank', 'en', 'cash', senses.slice(0, 1), authorized);
  await ai.choose(1, options, 'bank', 'en', '', senses, authorized);
  expect(complete).not.toHaveBeenCalled();
  expect((await run()).index).toBe(1);
  complete.mockResolvedValueOnce({ text: '1 or 2' });
  expect((await run()).index).toBe(-1);
  readerSpend.mockResolvedValue({ requests: 300, costMicros: 0 });
  expect((await run()).waiting).toBe(true);
  choice.model = 'cloud';
  choice.prices = { input: 2, output: 8 };
  expect((await run()).index).toBe(1);
  readerSpend.mockResolvedValue({ requests: 1, costMicros: 1000000 });
  expect((await run()).waiting).toBe(true);
  readerSpend.mockResolvedValue({ requests: 0, costMicros: 0 });
  authorized.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect((await run()).index).toBe(-1);
  expect(aiMonthKey(new Date(nextReset(new Date('2026-12-15'))))).toBe('2027-01');
  expect(selectMeanings(options, senses, 1).values?.map((v) => v.primary)).toEqual([false, true]);
  expect(selectMeanings({ ...options, fallback: 'review' }, senses, -1).suggested).toEqual(senses);
  expect(selectMeanings({ ...options, strategy: 'context' }, senses, 1).values).toHaveLength(1);
  await module.close();
});
it('keeps all online meanings in the requested language and distinguishes provider failures from misses', async () => {
  const definitions = Array.from({ length: 8 }, (_, i) => ({ definition: '<b>result ' + i + '</b>' }));
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ en: [{ definitions }], fr: [{ definitions: definitions.slice(0, 1) }] }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const found = await onlineMeanings('wiktionary', 'bank', 'en');
  expect(found).toHaveLength(8);
  expect(found[0].text).toBe('result 0');
  expect(await onlineMeanings('free', 'bank', 'en')).toEqual([]);
  await expect(onlineMeanings('free', 'bank', 'en')).rejects.toThrow();
});
function files(compressed: boolean, invalid = false) {
  const text = Buffer.from(compressed ? 'river edge\n\nsteep slope' : 'river edge\n\nfinancial institution');
  const idx = Buffer.alloc(13);
  idx.write('bank');
  idx.writeUInt32BE(text.length + Number(invalid), 9);
  const info = Buffer.from(
    "StarDict's dict ifo file\nversion=2.4.2\nwordcount=1\nidxfilesize=13\nbookname=" + (compressed ? 'Second' : 'First') + '\nsametypesequence=m\n',
  );
  return {
    *files() {
      for (const [filename, data] of [
        ['bank.ifo', info],
        [compressed ? 'bank.idx.gz' : 'bank.idx', compressed ? gzipSync(idx) : idx],
        [compressed ? 'bank.dict.dz' : 'bank.dict', compressed ? gzipSync(text) : text],
      ] as const)
        yield { filename, file: Readable.from([data]) };
    },
  } as unknown as FastifyRequest;
}
const url = process.env.VOCABULARY_TEST_URL;
it.skipIf(!url)(
  'processes, replays and reconciles two readers with private and shared dictionaries',
  async () => {
    const pool = new Pool({ connectionString: url });
    const db = drizzle(pool, { schema });
    const root = await mkdtemp(join(tmpdir(), 'bo-test-vocab-'));
    const owners = await db
      .insert(schema.users)
      .values([1, 2].map(() => ({ name: 'Fixture', username: randomUUID(), passwordHash: 'test' })))
      .returning();
    const [user, other] = owners.map((u) => ({ ...u, permissions: [Permission.KoreaderSync, Permission.Vocabulary] }) as unknown as RequestUser);
    const admin = { ...user, permissions: [...user.permissions, Permission.ManageAppSettings] };
    const choose = vi.fn().mockResolvedValue({ index: -1, waiting: false });
    const mod = await Test.createTestingModule({
      controllers: [VocabularySettingsController],
      providers: [
        VocabularyService,
        VocabularyJobs,
        VocabularyProcessingService,
        VocabularyDictionaryService,
        VocabularyImportService,
        VocabularyRepository,
        VocabularyVaultService,
        { provide: AuthService, useValue: { findActingUser: (id: number) => Promise.resolve(id === user.id ? user : null) } },
        { provide: VocabularyAiService, useValue: { choose, status: () => Promise.resolve({ summary: {} }) } },
        { provide: DB, useValue: db },
        { provide: storageConfig.KEY, useValue: { appDataPath: root } },
        { provide: appConfig.KEY, useValue: { vocabularyTools: true } },
        { provide: LibraryScopeService, useValue: { visibleIds: () => [library.id] } },
      ],
    }).compile();
    const [library] = await db.insert(schema.libraries).values({ name: randomUUID() }).returning();
    const settings = mod.get(VocabularySettingsController),
      service = mod.get(VocabularyService),
      sync = mod.get(VocabularyImportService),
      work = mod.get(VocabularyProcessingService);
    const fetch = vi.fn<(url: string) => Promise<Response>>().mockRejectedValue(new Error('Unexpected online lookup'));
    vi.stubGlobal('fetch', fetch);
    const prefs = { ...defaults, defaultLanguage: 'en' };
    let shared = '';
    try {
      await work.migrateLegacy();
      await settings.save(user, prefs);
      const send = async (deviceId: string, words: string[]) => {
        const run = await sync.start(user, { schemaVersion: 1, deviceId, consent: true, runId: randomUUID(), context: true, counters: false });
        const receipt = await sync.batch(user, run.generation, { deviceId, sequence: 1, rows: words.map((word) => ({ word, before: 'at the ' })) });
        await sync.finish(user, run.generation, { deviceId, sequence: 1, clean: true, confirmDrop: true });
        return receipt;
      };
      expect((await send('a', ['bank', 'rain', 'tea'])).inserted).toBe(3);
      await send('b', ['bank', 'bridge']);
      expect(await service.countActive(user)).toBe(5);
      expect(await service.countActive(other)).toBe(0);
      expect((await send('a', ['bank', 'rain', 'tea'])).updated).toBe(0);
      expect(await service.countActive(user)).toBe(5);
      await expect(settings.installShared(user, { language: 'en' }, files(true))).rejects.toThrow();
      const dictionary = mod.get(VocabularyDictionaryService);
      const location = { url: 'https://example.org/words.zip', language: 'en' };
      await expect(settings.remoteShared(user, location)).rejects.toThrow('Shared dictionaries');
      const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
      for await (const part of files(true).files()) {
        const chunks: Buffer[] = [];
        for await (const chunk of part.file) chunks.push(chunk);
        await zip.add(part.filename, new Uint8ArrayReader(Buffer.concat(chunks)));
      }
      const bytes = await zip.close();
      const host = vi
        .spyOn(network, 'safeFetch')
        .mockImplementation(() => Promise.resolve(new Response(Buffer.from(bytes), { headers: { etag: 'original' } })));
      const incoming = await settings.remote(user, location);
      await dictionary.indexNext();
      const ownerDict = async () => (await dictionary.list(user.id)).find((d) => d.id === incoming.id);
      const ready = await ownerDict();
      expect(ready).toMatchObject({ ready: true, words: 1 });
      expect(JSON.stringify(ready)).not.toContain('example.org');
      expect((await dictionary.localResults(other.id, ['bank'], [ready!])).size).toBe(0);
      const update = { updateId: incoming.id, language: 'en' };
      await expect(settings.remote(other, update)).rejects.toThrow();
      await expect(settings.remoteShared(admin, update)).rejects.toThrow();
      const table = schema.vocabularyDictionaries;
      const [firstEdition] = await db.select().from(table).where(eq(table.id, incoming.id));
      await db
        .update(table)
        .set({ metadata: { ...firstEdition.metadata!, checkedAt: '2025-01-01T00:00:00.000Z' } })
        .where(eq(table.id, incoming.id));
      host.mockResolvedValueOnce(new Response(null, { headers: { etag: 'replacement' } }));
      await dictionary.checkUpdates();
      expect((await ownerDict())?.updateAvailable).toBe(true);
      await settings.remote(user, update);
      host.mockResolvedValueOnce(new Response('bad zip'));
      await dictionary.indexNext();
      expect(await ownerDict()).toMatchObject({ ready: true, revision: ready?.revision, updateError: expect.stringMatching(/ZIP/) });
      expect((await settings.lookup(user, { language: 'en', term: 'bank' })).meanings).toHaveLength(2);
      await settings.remote(user, update);
      await dictionary.indexNext();
      expect((await ownerDict())?.revision).not.toBe(ready?.revision);
      expect((await ownerDict())?.updateError).toBeUndefined();
      await settings.remove(user, incoming.id);
      host.mockRestore();
      const malformed = await settings.install(user, { language: 'en' }, files(true, true));
      await dictionary.indexNext();
      expect((await dictionary.list(user.id)).find((d) => d.id === malformed.id)?.error).toContain('Invalid');
      await settings.remove(user, malformed.id);
      const local = await settings.install(user, { language: 'en' }, files(false));
      shared = (await settings.installShared(admin, { language: 'en' }, files(true))).id;
      await dictionary.indexNext();
      await dictionary.indexNext();
      expect((await settings.settings(other)).dictionaries.some((d) => d.id === local.id)).toBe(false);
      await expect(settings.remove(other, local.id)).rejects.toThrow();
      await settings.save(user, { ...prefs, disabled: [] });
      const result = await settings.lookup(user, { language: 'en', term: 'bank' });
      expect(result.meanings.map((m) => m.text)).toEqual(['river edge', 'financial institution', 'steep slope']);
      expect(result.meanings[0].provider).toContain('Second');
      expect(fetch).not.toHaveBeenCalled();
      await settings.save(user, prefs);
      await work.processNext(user.id);
      expect((await settings.progress(user)).processed).toBe(5);
      const banks = (await service.list(user, { q: 'bank' })).items;
      const bank = await service.detail(user, banks[0].id);
      expect(bank.meanings).toHaveLength(3);
      const chosen = await service.edit(user, bank.id, {
        revision: bank.revision,
        meanings: bank.meanings!.map((m, i) => ({ ...m, primary: i === 1 })),
      });
      expect(chosen.definition).toBe('financial institution');
      const legacy = await service.edit(user, bank.id, {
        revision: chosen.revision,
        definition: chosen.definition,
        provider: chosen.provider,
        notes: 'keep',
      });
      expect(legacy.meanings).toEqual(chosen.meanings);
      const donor = banks[1];
      expect(await service.duplicates(user, donor.id)).toMatchObject([{ id: bank.id }]);
      await expect(
        service.edit(user, donor.id, { revision: donor.revision, sourceId: donor.sources[0].id, targetId: bank.id, targetRevision: bank.revision }),
      ).rejects.toThrow();

      await service.edit(user, donor.id, {
        revision: donor.revision,
        sourceId: donor.sources[0].id,
        targetId: legacy.id,
        targetRevision: legacy.revision,
      });
      expect(await service.countActive(user)).toBe(4);
      const rain = (await service.list(user, { q: 'rain' })).items[0];
      await service.edit(user, rain.id, { revision: rain.revision, archived: true });
      expect(await service.countActive(user)).toBe(3);
      const [folder] = await db.insert(schema.libraryFolders).values({ libraryId: library.id, path: randomUUID() }).returning();
      const [book] = await db.insert(schema.books).values({ libraryId: library.id, libraryFolderId: folder.id, folderPath: folder.path }).returning();
      await db.insert(schema.bookMetadata).values({ bookId: book.id, title: 'Livre', language: 'fr' });
      const tea = (await service.list(user, { q: 'tea' })).items[0];
      expect(tea.language).toBe('en');
      await service.edit(user, tea.id, { revision: tea.revision, sourceId: tea.sources[0].id, bookId: book.id });
      await work.processNext(user.id);
      expect((await service.detail(user, tea.id)).language).toBe('fr');
      await settings.save(user, { ...prefs, aiPassages: true, resume: false });
      choose.mockResolvedValue({ index: -1, waiting: true });
      await send('third', ['bank']);
      await settings.process(user, { action: 'cancel' });
      expect((await settings.progress(user)).queued).toBe(0);
      await settings.process(user, { action: 'retry' });
      await work.processNext(user.id);
      expect((await settings.progress(user)).pending).toBe(1);
      const waiting = (await service.list(user, { deviceId: 'third' })).items[0];
      expect(waiting.definition).toBe('river edge');
      choose.mockResolvedValue({ index: 2, waiting: false });
      await work.processNext(user.id);
      expect((await settings.progress(user)).pending).toBe(1);
      await settings.process(user, { action: 'resume' });
      await work.processNext(user.id);
      const resolved = await service.detail(user, waiting.id);
      expect(resolved.definition).toBe('steep slope');
      expect(resolved.meanings).toHaveLength(3);
      expect((await settings.progress(user)).pending).toBe(0);
      await service.edit(user, resolved.id, { revision: resolved.revision, ignoreDuplicate: legacy.id });
      expect(await service.duplicates(user, resolved.id)).toHaveLength(0);
      expect(await service.duplicates(user, legacy.id)).toHaveLength(0);
      const [old] = await db.insert(schema.vocabularyEntries).values({ userId: user.id, term: 'bank', searchForm: 'bank' }).returning();
      await db.insert(schema.vocabularySources).values({ userId: user.id, entryId: old.id, deviceId: 'earlier', word: 'bank' });
      const jobs = mod.get(VocabularyJobs);
      const preview = await jobs.select(user, { ids: [old.id] });
      expect(preview).toMatchObject({ total: 1, missingLanguages: 1, missingDefinitions: 1 });
      const fill = await jobs.start(user, { selectionId: preview.id, action: 'fill', value: 'language', requestId: randomUUID() });
      for (let i = 0; i < 100; i++) {
        if ((await jobs.status(user, fill.id, 'bulk')).state !== 'running') break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect((await jobs.status(user, fill.id, 'bulk')).state).toBe('ready');
      await work.processNext(user.id);
      expect(await service.detail(user, old.id)).toMatchObject({ language: 'en', definition: '' });
      await settings.save(user, { ...prefs, autoExisting: true, strategy: 'review' });
      await work.processNext(user.id);
      const suggestion = await service.detail(user, old.id);
      expect(suggestion.proposal?.meanings).toHaveLength(3);
      const accepted = await service.edit(user, old.id, { revision: suggestion.revision, decision: 'accept' });
      const cleared = await service.edit(user, old.id, { revision: accepted.revision, meanings: [], language: '' });
      await settings.save(user, { ...prefs, autoExisting: true });
      await work.processNext(user.id);
      expect(await service.detail(user, old.id)).toMatchObject({ language: '', definition: '', meanings: [], revision: cleared.revision });
      const prior = await sync.start(user, { schemaVersion: 1, deviceId: 'a', consent: true, runId: randomUUID(), context: true, counters: false });
      await settings.save(user, { ...prefs, context: false, titles: false });
      await expect(sync.batch(user, prior.generation, { deviceId: 'a', sequence: 1, rows: [{ word: 'secret' }] })).rejects.toThrow('sharing');
      const updated = await sync.policy(user, 'a');
      const restricted = await sync.start(user, { ...updated, deviceId: 'a', schemaVersion: 1, consent: true, runId: randomUUID() });
      await expect(
        sync.batch(user, restricted.generation, { deviceId: 'a', sequence: 1, rows: [{ word: 'private', sourceTitle: 'private' }] }),
      ).rejects.toThrow('Unapproved');
      await expect(
        sync.batch(user, restricted.generation, { deviceId: 'a', sequence: 1, rows: [{ word: 'private', before: 'secret' }] }),
      ).rejects.toThrow('Unapproved');
      expect((await service.list(user, { q: 'private' })).items).toHaveLength(0);
      await service.purge(user, 'a', false);
      expect((await service.detail(user, legacy.id)).notes).toBe('keep');
      await expect(service.detail(user, tea.id)).rejects.toThrow();

      await settings.save(user, { ...prefs, disabled: [] });
      choose.mockResolvedValue({ index: -1, waiting: false });
      fetch.mockImplementation((url: string) =>
        Promise.resolve(
          url.includes('dictionaryapi.dev')
            ? new Response(null, { status: 403 })
            : Response.json({ en: [{ definitions: [{ definition: 'A marine animal' }] }] }),
        ),
      );
      await send('fourth', ['dolphin']);
      await work.processNext(user.id);
      const dolphin = (await service.list(user, { deviceId: 'fourth' })).items[0];
      expect(dolphin.definition).toBe('A marine animal');
      const [stored] = await db.select().from(schema.vocabularyEntries).where(eq(schema.vocabularyEntries.id, dolphin.id));
      expect(stored.work).toBe('done');
      expect(stored.inputKey).toBeTruthy();
      expect(await settings.progress(user)).toMatchObject({ failed: 0, notices: [{ source: 'Free Dictionary API', reason: 'blocked' }] });
      expect((await settings.progress(other)).notices).toEqual([]);
      const vault = mod.get(VocabularyVaultService);
      const captured = await vault.apply(user, {
        accountId: String(user.id),
        vaultId: randomUUID(),
        policyRevision: 1,
        captureId: randomUUID(),
        operationId: randomUUID(),
        fields: {
          term: 'bandwidth',
          language: 'en',
          notes: 'Think about the network',
          classification: 'domain',
          encounters: [{ encounterId: randomUUID(), kind: 'video', date: '2026-04-04' }],
        },
      });
      const lookup = vi
        .spyOn(dictionary, 'lookup')
        .mockResolvedValueOnce({ ...result, meanings: [{ text: 'A single suggestion', primary: true, provider: 'Example' }] });
      await work.processNext(user.id);
      const proposed = await service.detail(user, captured.entryId);
      expect(proposed.definition).toBe('');
      expect(proposed.proposal?.meanings?.[0].text).toBe('A single suggestion');
      expect(JSON.stringify(lookup.mock.calls)).not.toContain('Think about the network');
      const edited = await service.edit(user, captured.entryId, { revision: proposed.revision, favorite: true });
      expect(edited.definition).toBe('');
      const approvedCapture = await service.edit(user, captured.entryId, { revision: edited.revision, decision: 'accept' });
      expect(approvedCapture.definition).toBe('A single suggestion');
      expect(approvedCapture.notes).toBe('Think about the network');
      lookup.mockRestore();
    } finally {
      if (shared) await settings.removeShared(admin, shared);
      await db.delete(schema.users).where(
        inArray(
          schema.users.id,
          owners.map((o) => o.id),
        ),
      );
      await db.delete(schema.libraries).where(eq(schema.libraries.id, library.id));
      await rm(root, { recursive: true, force: true });
      await mod.close();
      await pool.end();
    }
  },
  30000,
);
