import type { VocabularyEntry, VocabularySource } from '@bookorbit/types';
import { expect, it } from 'vitest';
import { exportStart, exportRecord } from './vocabulary-export';

const at = '2026-12-20T00:00:00Z';
function source(deviceId: string): VocabularySource {
  return {
    id: 'source-' + deviceId,
    deviceId,
    word: 'run',
    sourceTitle: 'The Race',
    selectedText: 'ran',
    before: 'They ',
    after: ' home.',
    reportedAt: at,
    firstObservedAt: at,
    observedAt: at,
    counter: null,
    present: true,
    bookId: 2,
    matchedTitle: 'The Race',
    rejected: false,
    contextCleared: false,
  };
}
const fixture: VocabularyEntry = {
  id: 'abc',
  term: 'run',
  definition: 'move',
  language: 'en',
  favorite: true,
  archived: false,
  tags: ['verbs'],
  notes: 'personal',
  provider: '',
  revision: 1,
  firstSeenAt: at,
  updatedAt: at,
  sources: [source('first'), source('second')],
};
const options = { notes: false, context: true, format: 'json' } as const;
function deliver(word: VocabularyEntry) {
  return exportStart(options, 1, { tag: 'verbs' }) + exportRecord(word, options, true) + ']}';
}
it('can replay a two-source delivery and apply a correction with the same identifiers', () => {
  const collection = new Map<
    string,
    { entryId: string; definition: string; revision: number; sources: { sourceId: string; sourceTitle: string }[] }
  >();
  function receive(data: string) {
    const parsed = JSON.parse(data);
    expect(parsed).toMatchObject({ schemaVersion: 1, fields: { notes: false, context: true }, scope: { tag: 'verbs' } });
    for (const entry of parsed.entries) {
      const key = parsed.accountId + '/' + entry.entryId;
      if ((collection.get(key)?.revision ?? 0) < entry.revision) collection.set(key, entry);
    }
  }
  const initial = deliver(fixture);
  receive(initial);
  receive(initial);
  const change = deliver({
    ...fixture,
    revision: 2,
    definition: 'Move quickly on foot',
    sources: [{ ...fixture.sources[0], sourceTitle: 'New title' }, fixture.sources[1]],
  });
  receive(change);
  receive(initial);
  expect(collection.size).toBe(1);
  const entry = collection.get('1/abc')!;
  expect(entry.definition).toBe('Move quickly on foot');
  expect(entry.sources.map((s) => s.sourceId)).toEqual(['source-first', 'source-second']);
  expect(entry.sources[0]).toMatchObject({ sourceTitle: 'New title', selectedText: 'ran' });
  expect(entry).not.toHaveProperty('notes');
});
it('distinguishes redacted, explicitly cleared and unknown passages', () => {
  const word = {
    ...fixture,
    sources: fixture.sources.map((s, i) => ({ ...s, contextCleared: i === 0, selectedText: null, before: null, after: null })),
  };
  const [cleared, unknown] = JSON.parse(deliver(word)).entries[0].sources;
  expect(cleared).toMatchObject({ before: null, contextCleared: true });
  expect(unknown).toMatchObject({ before: null, contextCleared: false });
  expect(JSON.parse(exportRecord(word, { ...options, context: false }, true)).sources[0]).not.toHaveProperty('before');
});
