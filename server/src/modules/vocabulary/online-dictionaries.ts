import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import type { VocabularyDictionaryNotice, VocabularyDictionary, VocabularySettings } from '@bookorbit/types';
import { plain } from './stardict';

const objects = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((i) => i && typeof i === 'object') : []);
class DictionaryResponseError extends ServiceUnavailableException {
  constructor(
    readonly httpCode: number,
    readonly retryAfter: string | null,
  ) {
    super('Dictionary unavailable');
  }
}

export async function onlineMeanings(id: string, word: string, language: string) {
  const free = id === 'free';
  const url =
    (free ? 'https://api.dictionaryapi.dev/api/v2/entries/en/' : 'https://en.wiktionary.org/api/rest_v1/page/definition/') + encodeURIComponent(word);
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
    headers: { Accept: 'application/json', 'User-Agent': 'BookOrbit vocabulary lookup (https://github.com/emailnjv/bookorbit)' },
  });
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    if (res.status === 404) return [];
    throw new DictionaryResponseError(res.status, res.headers.get('retry-after'));
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of res.body) {
    if ((bytes += chunk.length) > 2_000_000) throw new BadRequestException('Oversize dictionary response');
    chunks.push(Buffer.from(chunk));
  }
  const data: unknown = JSON.parse(Buffer.concat(chunks).toString());
  return parseMeanings(data, word, language, free);
}

function parseMeanings(data: unknown, word: string, language: string, free: boolean, snapshot = false) {
  const wiki = 'https://en.wiktionary.org/wiki/';
  const license = free ? '3.0' : '4.0';
  const provider =
    (snapshot
      ? 'Free Dictionary API snapshot (https://github.com/MattDodsonEnglish/english-dictionary/releases/tag/v1.0.0), definitions extracted from '
      : free
        ? 'Free Dictionary API via '
        : '') +
    'Wiktionary contributors, ' +
    wiki +
    encodeURIComponent(word) +
    ' · CC BY-SA ' +
    license +
    ' https://creativecommons.org/licenses/by-sa/' +
    license +
    '/';
  const sections = free
    ? objects(data).flatMap((entry) => {
        if (
          (entry.license as { name?: string })?.name !== 'CC BY-SA 3.0' ||
          !Array.isArray(entry.sourceUrls) ||
          !entry.sourceUrls.includes(wiki + word)
        )
          return [];
        return objects(entry.meanings);
      })
    : objects((data as Record<string, unknown>)?.[language]);
  return sections.flatMap((section) =>
    objects(section.definitions).flatMap((def) => {
      if (typeof def.definition !== 'string') return [];
      const text = free ? def.definition.trim() : plain(def.definition);
      const partOfSpeech = typeof section.partOfSpeech === 'string' ? section.partOfSpeech.slice(0, 120) : '';
      return text && text.length <= 5000 ? [{ text, provider, partOfSpeech }] : [];
    }),
  );
}

function retryDelay(value: string | null) {
  if (!value) return 0;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Math.min(86400000, Math.max(0, ms || 0));
}

export class OnlineDictionaries {
  private readonly snapshot: string;
  private readonly outages = new Map<string, VocabularyDictionaryNotice>();

  constructor(appDataPath: string) {
    this.snapshot = join(appDataPath, 'vocabulary', 'free-dictionary-v1.sqlite');
  }

  private current(id: string) {
    const issue = this.outages.get(id);
    if (issue?.retryAt && Date.parse(issue.retryAt) <= Date.now()) {
      this.outages.delete(id);
      return;
    }
    return issue;
  }

  hasIssues() {
    return !!(this.current('free') || this.current('wiktionary'));
  }

  notices(settings: VocabularySettings) {
    const notices: VocabularyDictionaryNotice[] = [];
    for (const id of this.outages.keys()) {
      const issue = this.current(id);
      if (issue && !settings.disabled.includes(id)) notices.push(issue);
    }
    return notices;
  }

  private snapshotMeanings(word: string) {
    const db = new DatabaseSync(this.snapshot, { readOnly: true, allowExtension: false });
    try {
      const row = db.prepare('SELECT entries FROM dictionary WHERE word = ? AND length(cast(entries as blob)) <= 2000000').get(word);
      if (typeof row?.entries !== 'string') return [];
      return parseMeanings(JSON.parse(row.entries), word, 'en', true, true);
    } finally {
      db.close();
    }
  }

  async lookup(source: VocabularyDictionary, word: string, language: string) {
    const { id, name } = source;
    let notice = this.current(id);
    if (!notice) {
      try {
        const rows = await onlineMeanings(id, word, language);
        this.outages.delete(id);
        return { rows, notice: undefined };
      } catch (error) {
        const response = error instanceof DictionaryResponseError ? error : undefined;
        const reason = response?.httpCode === 403 ? 'blocked' : response?.httpCode === 429 ? 'limited' : 'unavailable';
        notice = { source: name, reason };
        // Only server-wide HTTP failures should pause requests for unrelated words.
        if (response && (reason !== 'unavailable' || response.httpCode >= 500)) {
          const delay = Math.max(reason === 'blocked' ? 1800000 : 60000, retryDelay(response.retryAfter));
          notice.retryAt = new Date(Date.now() + delay).toISOString();
          this.outages.set(id, notice);
        }
      }
    }
    if (id === 'free' && language === 'en' && existsSync(this.snapshot)) {
      try {
        const rows = this.snapshotMeanings(word);
        notice.snapshot = true;
        return { rows, notice };
      } catch {
        notice.snapshot = false;
      }
    }
    return { rows: [], notice };
  }
}
