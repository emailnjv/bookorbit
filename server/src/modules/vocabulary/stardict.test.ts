import { ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { receiveDictionary, unpackDictionary } from './stardict-archive';
import { buildIndex, indexedSenses } from './stardict-index';
import { checkDownload, dictionaryUrl, downloadDictionary } from './dictionary-download';
import * as http from '../../common/utils/safe-fetch';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bookorbit-dict-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { force: true, recursive: true });
});

async function archive(extra?: string, source = 0) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false });
  const add = (path: string, data: Buffer) => writer.add(path, new Uint8ArrayReader(data));
  const text = Buffer.from(
    '<p><b>Verb</b></p><ol><li>Rest.</li><ol><li>Synonym: doze</li></ol><li>Stay asleep.</li></ol><p>From Old English.</p><svg>' +
      ' '.repeat(66000) +
      '</svg>',
  );
  const index = Buffer.alloc(18);
  index.write('sleep');
  index.writeUInt32BE(text.length, 14);
  const alias = Buffer.alloc(10);
  alias.write('slept');
  alias.writeUInt32BE(source, 6);
  await add(
    'folder/en.ifo',
    Buffer.from(
      "StarDict's dict ifo file\nversion=3.0.0\nwordcount=1\nidxoffsetbits=64\nidxfilesize=18\nsynwordcount=1\nbookname=English\nsametypesequence=h\n",
    ),
  );
  await add('folder/en.idx.gz', gzipSync(index));
  await add('folder/en.dict.dz', gzipSync(text));
  await add('folder/en.syn', alias);
  if (extra) await add(extra, Buffer.from('x'));
  return Buffer.from(await writer.close());
}
it('reads a ZIP with large HTML, 64-bit offsets, separate meanings and aliases', async () => {
  const bytes = await archive();
  const req = {
    *files() {
      yield { filename: 'English.ZIP', file: Readable.from([bytes]) };
    },
  } as unknown as FastifyRequest;
  expect(await receiveDictionary(req, dir)).toBeNull();
  const info = await unpackDictionary(join(dir, 'archive.zip'), dir);
  const report = vi.fn().mockResolvedValue(undefined);
  await buildIndex(dir, info, report);
  expect(report).toHaveBeenCalledWith(2);
  const meanings = await indexedSenses(dir, 'h', ['sleep', 'slept', 'absent']);
  expect(meanings.get('sleep')).toEqual(['Verb · Rest.\nSynonym: doze\nEtymology · From Old English.', 'Verb · Stay asleep.']);
  expect(meanings.get('slept')).toEqual(meanings.get('sleep'));
  expect(meanings.has('absent')).toBe(false);
});
it.each(['../escape.ifo', 'other/en.idx', 'folder/en.idx'])('refuses unsafe or mismatched ZIP members %s', async (extra) => {
  const zip = join(dir, 'file.zip');
  await writeFile(zip, await archive(extra));
  await expect(unpackDictionary(zip, dir)).rejects.toThrow(/Unsafe|matching|Duplicate/);
});
it('reports the position of an invalid alias', async () => {
  const zip = join(dir, 'file.zip');
  await writeFile(zip, await archive(undefined, 1));
  const info = await unpackDictionary(zip, dir);
  await expect(buildIndex(dir, info, vi.fn())).rejects.toThrow(/Alias 1/);
});
it('guards dictionary requests and rechecks redirects', async () => {
  for (const raw of ['http://example.org', 'https://user:password@example.org', 'https://example.org:9443/'])
    expect(() => dictionaryUrl(raw)).toThrow();
  await expect(checkDownload('https://127.0.0.1/dict.zip', 'old')).rejects.toThrow(/public HTTPS/);
  const fetch = vi
    .spyOn(http, 'safeFetch')
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'http://example.org/other.zip' } }));
  await expect(downloadDictionary('https://example.org/en.zip', join(dir, 'dictionary.zip'), vi.fn())).rejects.toThrow(/public HTTPS/);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][2]).toMatchObject({ pinResolvedAddress: true, blockLinkLocal: true });
});
it('checks a stable download by HEAD and limits ZIP downloads before writing', async () => {
  const url = 'https://example.org/en.zip';
  const fetch = vi.spyOn(http, 'safeFetch').mockResolvedValue(new Response(null, { headers: { etag: 'new' } }));
  expect(await checkDownload(url, 'old')).toBe(true);
  expect(await checkDownload(url, 'new')).toBe(false);
  expect(fetch.mock.calls[0][1]?.method).toBe('HEAD');
  fetch.mockResolvedValueOnce(new Response('x', { headers: { 'content-length': '400000000' } }));
  await expect(downloadDictionary(url, join(dir, 'too-big'), vi.fn())).rejects.toThrow('256 MiB');
});
