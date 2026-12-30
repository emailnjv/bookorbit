import { Test } from '@nestjs/testing';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { VOCABULARY_DEFAULTS, type VocabularyDictionary } from '@bookorbit/types';
import { storageConfig } from '../../config/config';
import { AuthService } from '../auth/auth.service';
import { VocabularyRepository } from './vocabulary.repository';
import { VocabularyDictionaryService } from './vocabulary-dictionary.service';

const free: VocabularyDictionary = { id: 'free', scope: 'online', name: 'Free Dictionary API', language: 'en', ready: true, version: '2', words: 0 };
const wiki: VocabularyDictionary = { ...free, id: 'wiktionary', name: 'Wiktionary', language: '*' };
const prefs = { ...VOCABULARY_DEFAULTS, disabled: [] };
const data = [
  {
    license: { name: 'CC BY-SA 3.0' },
    sourceUrls: ['https://en.wiktionary.org/wiki/bank'],
    meanings: [{ definitions: [{ definition: 'River edge' }] }],
  },
];
const wikiResponse = () => Response.json({ en: [{ definitions: [{ definition: 'Banking institution' }] }] });
const denied = () => new Response('Challenge', { status: 403 });
const miss = () => new Response(null, { status: 404 });
let service: VocabularyDictionaryService;
let root: string;
const request = vi.fn();
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'bo-lookup-'));
  const mod = await Test.createTestingModule({
    providers: [
      VocabularyDictionaryService,
      { provide: VocabularyRepository, useValue: {} },
      { provide: AuthService, useValue: {} },
      { provide: storageConfig.KEY, useValue: { appDataPath: root } },
    ],
  }).compile();
  service = mod.get(VocabularyDictionaryService);
  vi.stubGlobal('fetch', request.mockReset());
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});
const lookup = (sources = [free, wiki]) => service.lookup(7, 'bank', 'en', prefs, sources);
it.each([
  [free, wiki],
  [wiki, free],
])('keeps results when a different dictionary is blocked, starting with %o', async (first, second) => {
  request.mockImplementation((url: string) => Promise.resolve(url.includes('dictionaryapi.dev') ? denied() : wikiResponse()));
  const result = await lookup([first, second]);
  expect(result).toMatchObject({
    failed: false,
    meanings: [{ text: 'Banking institution', primary: true }],
    notices: [{ source: free.name, reason: 'blocked' }],
  });
  expect(await service.noticesFor(7, prefs)).toEqual(result.notices);
  expect(await service.noticesFor(8, VOCABULARY_DEFAULTS)).toEqual([]);
});
it('separates clean misses, failures and an unavailable optional local dictionary', async () => {
  request.mockResolvedValueOnce(miss()).mockResolvedValueOnce(miss()).mockResolvedValueOnce(denied()).mockResolvedValueOnce(miss());
  expect(await lookup()).toMatchObject({ failed: false, meanings: [], notices: [] });
  expect(await lookup()).toMatchObject({ failed: true, meanings: [], notices: [{ source: free.name }] });
  const local: VocabularyDictionary = { ...free, scope: 'personal', id: 'private', name: 'Local', ready: false, error: 'indexing failed' };
  request.mockResolvedValueOnce(wikiResponse());
  expect(await service.lookup(7, 'bank', 'en', { ...prefs, combination: 'merge' }, [local, wiki])).toMatchObject({
    failed: false,
    notices: [{ source: 'Local', reason: 'index' }],
    meanings: [{ text: 'Banking institution' }],
  });
});
it('uses the verified local format during cooldown, then recovers on a successful live response', async () => {
  await mkdir(join(root, 'vocabulary'));
  const db = new DatabaseSync(join(root, 'vocabulary', 'free-dictionary-v1.sqlite'));
  db.exec('CREATE TABLE dictionary (word TEXT PRIMARY KEY, entries TEXT)');
  db.prepare('INSERT INTO dictionary VALUES (?,?)').run('bank', JSON.stringify(data));
  db.close();
  vi.useFakeTimers();
  request.mockResolvedValueOnce(denied()).mockResolvedValueOnce(Response.json(data));
  expect(await lookup([free])).toMatchObject({
    failed: false,
    meanings: [{ text: 'River edge', provider: expect.stringContaining('snapshot') }],
    notices: [{ reason: 'blocked', snapshot: true }],
  });
  expect((await lookup([free])).failed).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
  expect(await service.lookup(7, 'bank', 'en', VOCABULARY_DEFAULTS, [free])).toMatchObject({ available: false, meanings: [], notices: [] });
  vi.advanceTimersByTime(1800001);
  const result = await lookup([free]);
  expect(result.notices).toEqual([]);
  expect(result.meanings[0].provider).not.toContain('snapshot');
  expect(request).toHaveBeenCalledTimes(2);
});
it('respects Retry-After and checks authorization even during a pause', async () => {
  vi.useFakeTimers();
  request.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '180' } })).mockResolvedValueOnce(wikiResponse());
  expect(await lookup([wiki])).toMatchObject({ failed: true, notices: [{ reason: 'limited' }] });
  vi.advanceTimersByTime(90000);
  expect((await lookup([wiki])).failed).toBe(true);
  await expect(service.lookup(7, 'bank', 'en', prefs, [wiki], () => Promise.resolve(false))).rejects.toThrow('Lookup canceled');
  expect(request).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(90001);
  expect((await lookup([wiki])).failed).toBe(false);
});
