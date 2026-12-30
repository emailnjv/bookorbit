import { BadRequestException, HttpException, PayloadTooLargeException } from '@nestjs/common';
import { ERR_UNSAFE_FILENAME, Reader, ZipReader } from '@zip.js/zip.js';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, readFile, rm, stat, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import type { FastifyRequest } from 'fastify';

const mb = 1024 * 1024;
export const archiveLimit = 256 * mb;
const size = { ifo: 65536, idx: 128 * mb, dict: 768 * mb, syn: 96 * mb };
const filename = /^(.+?)\.(ifo|idx(?:\.gz)?|dict(?:\.dz)?|syn)$/i;

export function invalid(reason: string): never {
  throw new BadRequestException('Invalid StarDict dictionary. ' + reason);
}
export function decode(data: Buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    invalid('Expected UTF-8 text.');
  }
}
function checkSize(bytes: number, max: number, label: string) {
  if (bytes > max) throw new PayloadTooLargeException(label + ' exceeds ' + max / mb + ' MiB.');
}
function bounded(max: number, label: string) {
  let bytes = 0;
  return new Transform({
    transform(chunk: Buffer, _, done) {
      bytes += chunk.length;
      try {
        checkSize(bytes, max, label);
        done(null, chunk);
      } catch (e) {
        done(e as Error);
      }
    },
  });
}
class ArchiveReader extends Reader<FileHandle> {
  constructor(
    private readonly file: FileHandle,
    length: number,
  ) {
    super(file);
    this.size = length;
  }
  async readUint8Array(index: number, length: number) {
    checkSize(length, 4 * mb, 'ZIP directory or read block');
    const data = Buffer.alloc(Math.min(length, this.size - index));
    const { bytesRead } = await this.file.read(data, 0, data.length, index);
    return data.subarray(0, bytesRead);
  }
}
class Parts {
  private base = '';
  private seen = new Set<string>();
  constructor(private readonly dir: string) {}
  add(path: string) {
    const match = filename.exec(path);
    if (!match || (this.base && match[1] !== this.base)) invalid('Use one matching set of .ifo, .idx, .dict and optional .syn files.');
    this.base = match[1];
    const extension = match[2].toLowerCase();
    const key = extension.split('.')[0] as keyof typeof size;
    if (this.seen.has(key)) invalid('Duplicate .' + key + ' file.');
    this.seen.add(key);
    return { extension, path: join(this.dir, extension), max: Math.min(size[key], archiveLimit) };
  }
  async finish() {
    const missing = ['ifo', 'idx', 'dict'].filter((key) => !this.seen.has(key));
    if (missing.length) invalid('Missing .' + missing.join(', .') + ' file(s).');
    return readInfo(this.dir, this.seen.has('syn'));
  }
}
async function expand(dir: string, extension: string) {
  if (extension !== 'idx.gz' && extension !== 'dict.dz') return;
  const key = extension === 'idx.gz' ? 'idx' : 'dict';
  const src = join(dir, extension);
  try {
    await pipeline(
      createReadStream(src),
      createGunzip(),
      bounded(size[key], 'Expanded .' + key),
      createWriteStream(join(dir, key), { flags: 'wx', mode: 0o600 }),
    );
    await rm(src);
  } catch (err) {
    if (err instanceof HttpException) throw err;
    invalid('Cannot decompress .' + extension + '. Check the gzip data and available disk space.');
  }
}
export async function receiveDictionary(req: FastifyRequest, dir: string) {
  const parts = new Parts(dir);
  let count = 0,
    zip = false;
  for await (const file of req.files({ limits: { files: 4, fields: 0, fileSize: archiveLimit } })) {
    const archive = /\.zip$/i.test(file.filename);
    if (zip || (archive && count) || /[/\\\0]/.test(file.filename)) invalid('Upload just one ZIP or the individual files.');
    count++;
    zip = archive;
    const part = zip ? { extension: 'zip', path: join(dir, 'archive.zip'), max: archiveLimit } : parts.add(file.filename);
    await pipeline(file.file, bounded(part.max, '.' + part.extension), createWriteStream(part.path, { flags: 'wx', mode: 0o600 }));
    if (file.file.truncated) throw new PayloadTooLargeException('Dictionary file exceeds 256 MiB.');
    await expand(dir, part.extension);
  }
  return zip ? null : parts.finish();
}
export async function unpackDictionary(archive: string, dir: string) {
  const file = await open(archive, 'r');
  const parts = new Parts(dir);
  try {
    const length = (await file.stat()).size;
    checkSize(length, archiveLimit, 'ZIP file');
    const zip = new ZipReader(new ArchiveReader(file, length), { useWebWorkers: false, checkSignature: true, checkOverlappingEntry: true });
    try {
      let count = 0;
      for await (const entry of zip.getEntriesGenerator()) {
        if (++count > 128) invalid('ZIP contains more than 128 files.');
        const path = entry.filename;
        if (entry.encrypted || entry.symlink || /[\\\0]|^\/|^[A-Za-z]:|(?:^|\/)\.\.(?:\/|$)/.test(path))
          invalid('Unsafe, linked or encrypted ZIP member.');
        if (entry.directory || !filename.test(path) || path.startsWith('__MACOSX/')) continue;
        const part = parts.add(path);
        checkSize(entry.uncompressedSize, part.max, '.' + part.extension);
        const out = await open(part.path, 'wx', 0o600);
        let bytes = 0;
        try {
          await entry.getData(
            new WritableStream<Uint8Array>({
              async write(chunk) {
                bytes += chunk.length;
                checkSize(bytes, part.max, '.' + part.extension);
                await out.writeFile(chunk);
              },
            }),
          );
          if (bytes !== entry.uncompressedSize) invalid('Truncated .' + part.extension + ' file.');
        } finally {
          await out.close();
        }
        await expand(dir, part.extension);
      }
    } finally {
      await zip.close();
    }
  } catch (err) {
    if (err instanceof HttpException) throw err;
    if (err instanceof Error && err.message === ERR_UNSAFE_FILENAME) invalid('Unsafe filename in ZIP archive.');
    invalid('Cannot open ZIP or verify its checksum. Use a complete, unencrypted StarDict archive.');
  } finally {
    await file.close();
  }
  return parts.finish();
}
async function readInfo(dir: string, hasSynonyms: boolean) {
  const info = decode(await readFile(join(dir, 'ifo')))
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/);
  if (info.shift() !== "StarDict's dict ifo file") invalid('Missing .ifo header.');
  const props = new Map(info.map((line) => [line.split('=')[0], line.slice(line.indexOf('=') + 1)]));
  const name = props.get('bookname')?.trim();
  const version = props.get('version');
  const format = props.get('sametypesequence') ?? '';
  const words = Number(props.get('wordcount'));
  const synonyms = Number(props.get('synwordcount') ?? 0);
  const width = Number(props.get('idxoffsetbits') ?? 32);
  const date = props.get('date');
  if (!name || name.length > 180 || /[\r\n\0]/.test(name)) invalid('Check the bookname in .ifo.');
  if (!version || !['2.4.2', '3.0.0'].includes(version)) invalid('Supported versions are 2.4.2 and 3.0.0.');
  if (!/^[a-zA-Z]{0,32}$/.test(format) || (format && !/[mlghxwy]/.test(format)) || ![32, 64].includes(width))
    invalid('Unsupported field format or offset width in .ifo.');
  if (!Number.isSafeInteger(words) || words < 1 || words > 4000000 || !Number.isSafeInteger(synonyms) || synonyms < 0 || synonyms > 4000000)
    invalid('Expected 1 to 4,000,000 headwords and up to 4 million aliases.');
  if (hasSynonyms !== synonyms > 0) invalid('Include the matching .syn file when .ifo declares synonyms.');
  if (Number(props.get('idxfilesize')) !== (await stat(join(dir, 'idx'))).size) invalid('The .idx size disagrees with idxfilesize in .ifo.');
  return { name, version, words, format, synonyms, width, edition: date && /^\d{4}-\d\d-\d\d$/.test(date) ? date : undefined };
}
export type DictionaryInfo = Awaited<ReturnType<typeof readInfo>>;
