import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { createWriteStream } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { load } from 'cheerio';
import type { FastifyRequest } from 'fastify';
import { vocabularyKey } from './vocabulary.utils';

const mb = 1024 * 1024;
const size = { ifo: 65536, idx: 32 * mb, dict: 256 * mb, syn: 8 * mb };
function invalid(): never {
  throw new BadRequestException('Invalid or unsupported StarDict files. Use matching UTF-8 .ifo, .idx and .dict files.');
}
function bounded(max: number) {
  let bytes = 0;
  return new Transform({
    transform(chunk: Buffer, _, done) {
      bytes += chunk.length;
      if (bytes > max) done(new PayloadTooLargeException('Expanded dictionary is too large'));
      else done(null, chunk);
    },
  });
}
function decode(data: Buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    invalid();
  }
}
export function plain(text: string) {
  const $ = load(text);
  $('script,style').remove();
  $('br').replaceWith('\n');
  $('li,p,div').append('\n');
  return $.root().text().trim();
}
export async function receiveDictionary(req: FastifyRequest, dir: string) {
  const seen = new Set<string>();
  let base = '';
  for await (const file of req.files({ limits: { files: 4, fields: 0, fileSize: 128 * mb } })) {
    const m = /^([^/\\\0]+?)\.(ifo|idx(?:\.gz)?|dict(?:\.dz)?|syn)$/i.exec(file.filename);
    if (!m || (base && m[1] !== base)) invalid();
    base = m[1];
    const ext = m[2].split('.')[0].toLowerCase() as keyof typeof size;
    if (seen.has(ext)) invalid();
    seen.add(ext);
    const out = createWriteStream(join(dir, ext), { flags: 'wx', mode: 0o600 });
    if (m[2].includes('.')) {
      try {
        await pipeline(file.file, createGunzip(), bounded(size[ext]), out);
      } catch (err) {
        if (err instanceof PayloadTooLargeException) throw err;
        invalid();
      }
    } else await pipeline(file.file, bounded(size[ext]), out);
    if (file.file.truncated) throw new PayloadTooLargeException('Dictionary file exceeds 128 MB');
  }
  const missing = ['ifo', 'idx', 'dict'].filter((key) => !seen.has(key));
  if (missing.length) throw new BadRequestException('Missing StarDict files .' + missing.join(', .'));
  const info = decode(await readFile(join(dir, 'ifo')))
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  if (info.shift() !== "StarDict's dict ifo file") invalid();
  const props = new Map(info.map((line) => [line.split('=')[0], line.slice(line.indexOf('=') + 1)]));
  const name = props.get('bookname')?.trim();
  const version = props.get('version');
  const format = props.get('sametypesequence') ?? '';
  const words = Number(props.get('wordcount'));
  const synonyms = Number(props.get('synwordcount') ?? 0);
  const width = Number(props.get('idxoffsetbits') ?? 32);
  if (
    !name ||
    name.length > 180 ||
    name.includes('\0') ||
    !version ||
    !['2.4.2', '3.0.0'].includes(version) ||
    !/^[a-zA-Z]{0,32}$/.test(format) ||
    !Number.isSafeInteger(words) ||
    words < 1 ||
    words > 1000000 ||
    !Number.isSafeInteger(synonyms) ||
    synonyms < 0 ||
    synonyms > 250000 ||
    ![32, 64].includes(width) ||
    seen.has('syn') !== synonyms > 0 ||
    Number(props.get('idxfilesize')) !== (await stat(join(dir, 'idx'))).size
  )
    invalid();
  return { name, version, words, format, synonyms, width };
}
function senses(data: Buffer, format: string) {
  const result: string[] = [];
  let pos = 0,
    field = 0;
  while (pos < data.length) {
    const type = format ? format[field++] : String.fromCharCode(data[pos++]);
    if (!type || !/[A-Za-z]/.test(type)) invalid();
    const last = format && field === format.length;
    const binary = type === type.toUpperCase();
    let end = data.length;
    if (!last) {
      if (binary) {
        if (pos + 4 > data.length) invalid();
        end = pos + 4 + data.readUInt32BE(pos);
        pos += 4;
      } else end = data.indexOf(0, pos);
    }
    if (end < pos || end > data.length) invalid();
    if (!binary && 'mlghxwy'.includes(type)) {
      const value = decode(data.subarray(pos, end)).replace(/\0+$/, '');
      const text = 'ghxw'.includes(type) ? plain(value) : value;
      for (const line of text.split(/\r?\n(?=\s*(?:\d+[.)]\s|[•-]\s))|\r?\n\r?\n/)) {
        if (line.length > 5000 || line.includes('\0')) invalid();
        if (line.trim()) result.push(line.trim());
      }
    }
    pos = end + (!binary && !last ? 1 : 0);
  }
  if (!result.length || result.length > 256) invalid();
  return result;
}
export async function* dictionaryRows(dir: string, meta: Awaited<ReturnType<typeof receiveDictionary>>) {
  const index = await readFile(join(dir, 'idx'));
  const file = await open(join(dir, 'dict'), 'r');
  try {
    const { size: total } = await file.stat();
    let p = 0,
      offset = -1,
      window = Buffer.alloc(0);
    for (let ordinal = 0; ordinal < meta.words; ordinal++) {
      const stop = index.indexOf(0, p);
      const bytes = meta.width / 8;
      if (stop <= p || stop - p > 1024 || stop + 1 + bytes + 4 > index.length) invalid();
      const word = vocabularyKey(decode(index.subarray(p, stop)));
      p = stop + 1;
      const start = bytes === 4 ? index.readUInt32BE(p) : Number(index.readBigUInt64BE(p));
      p += bytes;
      const length = index.readUInt32BE(p);
      p += 4;
      if (!word || start < 0 || start + length > total || length > 65536 || !length) invalid();
      if (start < offset || start + length > offset + window.length) {
        window = Buffer.alloc(Math.min(mb, total - start));
        offset = start;
        const read = await file.read(window, 0, window.length, start);
        if (read.bytesRead < length) invalid();
        window = window.subarray(0, read.bytesRead);
      }
      yield { ordinal, word, senses: senses(window.subarray(start - offset, start - offset + length), meta.format) };
    }
    if (p !== index.length) invalid();
  } finally {
    await file.close();
  }
}
export async function* synonymRows(dir: string, count: number, words: number) {
  if (!count) return;
  const data = await readFile(join(dir, 'syn'));
  let p = 0;
  for (let i = 0; i < count; i++) {
    const end = data.indexOf(0, p);
    if (end <= p || end - p > 1024 || end + 5 > data.length) invalid();
    const word = vocabularyKey(decode(data.subarray(p, end)));
    const source = data.readUInt32BE(end + 1);
    if (!word || source >= words) invalid();
    yield { ordinal: words + i, word, source };
    p = end + 5;
  }
  if (p !== data.length) invalid();
}
