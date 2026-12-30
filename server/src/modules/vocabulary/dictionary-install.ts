import { HttpException, BadRequestException } from '@nestjs/common';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { DictionaryProgress } from '@bookorbit/types';
import type { vocabularyDictionaries } from '../../db/schema';
import { downloadDictionary } from './dictionary-download';
import { unpackDictionary } from './stardict-archive';
import { buildIndex } from './stardict-index';

type Dictionary = typeof vocabularyDictionaries.$inferSelect;
type Metadata = NonNullable<Dictionary['metadata']>;
export function dictionaryFailure(error: unknown) {
  return error instanceof HttpException ? error.message : 'Indexing failed. Check available storage and retry.';
}

export async function prepareDictionary(dir: string, row: Dictionary, metadata: Metadata, report: (progress: DictionaryProgress) => Promise<void>) {
  const { source, archive } = metadata;
  const revision = metadata.staging ?? '.';
  const target = join(dir, revision);
  let { format, width, synonyms, edition, validator } = metadata;
  let { name, version, words } = row;
  if (source || archive) {
    const zip = source ? join(target, 'download.zip') : join(dir, 'archive.zip');
    if (!metadata.staging) throw new BadRequestException('Missing staging directory');
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { mode: 0o700 });
    if (source) {
      await report({ phase: 'Downloading' });
      validator = await downloadDictionary(source, zip, report);
    }
    await report({ phase: 'Extracting' });
    ({ format, width, synonyms, edition, name, version, words } = await unpackDictionary(zip, target));
    if (source) await rm(zip);
  }
  const update = (completed: number) => report({ phase: 'Indexing', completed, total: words + synonyms });
  await update(0);
  await buildIndex(target, { name, version, words, synonyms, width, format, edition }, update);
  const ready: Metadata = { format, width, synonyms, edition, source, validator, revision, checkedAt: source ? new Date().toISOString() : undefined };
  return { name, version, words, metadata: ready };
}
