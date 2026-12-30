import { BadRequestException } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import { vocabularyKey } from './vocabulary.utils';
import { decode, invalid, type DictionaryInfo } from './stardict-archive';
import { senses } from './stardict';

const mb = 1024 * 1024;
const filename = 'index.sqlite';

async function validateText(path: string) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  try {
    for await (const chunk of createReadStream(path, { highWaterMark: 256 * 1024 })) decoder.decode(chunk, { stream: true });
    decoder.decode();
  } catch (error) {
    if (error instanceof TypeError) invalid('Expected UTF-8 text in .dict.');
    throw error;
  }
}

export async function buildIndex(dir: string, info: DictionaryInfo, progress: (count: number) => Promise<void>) {
  const total = (await stat(join(dir, 'dict'))).size;
  if (info.format && /^[a-z]+$/.test(info.format)) await validateText(join(dir, 'dict'));
  const db = new DatabaseSync(join(dir, filename));
  try {
    db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-8192; PRAGMA temp_store=FILE;');
    db.exec(
      'DROP TABLE IF EXISTS entries; DROP TABLE IF EXISTS aliases; CREATE TABLE entries(id INTEGER PRIMARY KEY,word TEXT, variant INTEGER, start INTEGER, length INTEGER); CREATE INDEX headword ON entries(word); CREATE TABLE aliases(word TEXT, target INTEGER); CREATE INDEX alias ON aliases(word);',
    );
    const headword = db.prepare('INSERT INTO entries VALUES(?,?,?,?,?)');
    const alias = db.prepare('INSERT INTO aliases VALUES(?,?)');
    const width = info.width / 8;
    let count = 0;
    for (const part of ['idx', 'syn'] as const) {
      const isAlias = part === 'syn';
      const expected = isAlias ? info.synonyms : info.words;
      if (!expected) continue;
      let ordinal = 0;
      let remainder: Buffer = Buffer.alloc(0);
      db.exec('BEGIN');
      for await (const chunk of createReadStream(join(dir, part), { highWaterMark: 64 * 1024 })) {
        const data: Buffer = remainder.length ? Buffer.concat([remainder, chunk]) : chunk;
        let pos = 0;
        while (pos < data.length) {
          const end = data.indexOf(0, pos);
          const next = end + 1 + 4 + (isAlias ? 0 : width);
          if (end < 0 || next > data.length) break;
          if (end - pos > 1024 || ordinal >= expected) invalid('Check .' + part + ' record ' + (ordinal + 1) + ' or the count in .ifo.');
          const raw = decode(data.subarray(pos, end));
          const word = vocabularyKey(raw);
          if (!word) invalid('Empty word in .' + part + ' record ' + (ordinal + 1) + '.');
          const value = data.readUInt32BE(next - 4);
          if (isAlias) {
            if (value >= info.words) invalid('Alias ' + (ordinal + 1) + ' references an unknown headword.');
            alias.run(word, value);
          } else {
            const start = width === 4 ? data.readUInt32BE(end + 1) : Number(data.readBigUInt64BE(end + 1));
            if (!value || value > mb || start + value > total)
              invalid('Bad .dict offset or length at headword ' + (ordinal + 1) + ' (1 MiB maximum).');
            headword.run(ordinal, word, Number(raw !== word), start, value);
          }
          ordinal++;
          pos = next;
          if (++count % 25000 === 0) {
            db.exec('COMMIT');
            await progress(count);
            db.exec('BEGIN');
          }
        }
        remainder = data.subarray(pos);
        if (remainder.length > 1037) invalid('Unterminated or oversized word in .' + part + '.');
        await setImmediate();
      }
      db.exec('COMMIT');
      if (remainder.length || ordinal !== expected) invalid('Expected ' + expected + ' complete .' + part + ' records. Found ' + ordinal + '.');
    }
    await progress(count);
  } finally {
    db.close();
  }
}

export async function indexedSenses(dir: string, format: string, words: string[]) {
  const db = new DatabaseSync(join(dir, filename), { readOnly: true });
  const found = new Map<string, string[]>();
  try {
    const search = db.prepare(
      'SELECT id, variant, start, length FROM entries WHERE word=? UNION SELECT e.id,e.variant,e.start,e.length FROM aliases a JOIN entries e ON a.target=e.id WHERE a.word=? ORDER BY variant,id LIMIT 257',
    );
    const file = await open(join(dir, 'dict'), 'r');
    let bytes = 0;
    try {
      for (const word of words) {
        const rows = search.all(word, word);
        if (!rows.length) continue;
        if (rows.length > 256) throw new BadRequestException('Too many dictionary records for this word.');
        const result: string[] = [];
        for (const row of rows) {
          const length = Number(row.length);
          bytes += length;
          if (length > mb || bytes > 8 * mb) throw new BadRequestException('Dictionary lookup exceeds 8 MiB.');
          const record = Buffer.alloc(length);
          const read = await file.read(record, 0, length, Number(row.start));
          if (read.bytesRead !== length) invalid('Truncated .dict record.');
          result.push(...senses(record, format));
        }
        found.set(word, result);
      }
    } finally {
      await file.close();
    }
  } finally {
    db.close();
  }
  return found;
}
