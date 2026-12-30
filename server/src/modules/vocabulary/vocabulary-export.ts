import type { VocabularyFilter, VocabularyEntry, VocabularyFormat } from '@bookorbit/types';
export interface ExportOptions {
  format: VocabularyFormat;
  notes: boolean;
  context: boolean;
}
export const exportTypes = {
  json: ['json', 'application/json'],
  csv: ['csv', 'text/csv'],
  tsv: ['tsv', 'text/tab-separated-values'],
  markdown: ['md', 'text/markdown'],
};
const fields = [
  'entryId',
  'term',
  'language',
  'definition',
  'provider',
  'tags',
  'favorite',
  'archived',
  'firstSeenAt',
  'updatedAt',
  'bookOrbitUrl',
  'sourceCount',
  'sourceTitle',
  'bookId',
  'selectedText',
  'before',
  'after',
  'notes',
];
function cell(value: string | number | boolean | null | undefined, sep: string) {
  let s = String(value ?? '');
  if (/^\s*[=+@-]|^[\r\n\t]/.test(s)) s = "'" + s;
  return s.includes(sep) || /["\t\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}
function escapeMd(value: string) {
  return value.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>!#|$~^&-]/g, '\\$&');
}
export function exportStart(o: ExportOptions, accountId: number, scope: VocabularyFilter) {
  if (o.format === 'json')
    return (
      JSON.stringify({
        schemaVersion: 1,
        accountId: String(accountId),
        generatedAt: new Date().toISOString(),
        scope,
        fields: { notes: o.notes, context: o.context },
      }).slice(0, -1) + ',"entries":['
    );
  if (o.format === 'markdown') return '# Vocabulary\n\n';
  return fields.join(o.format === 'csv' ? ',' : '\t') + '\r\n';
}
export function exportRecord(entry: VocabularyEntry, o: ExportOptions, first: boolean) {
  const { id, notes, sources, ...rest } = entry;
  const url = '/vocabulary?entry=' + id;
  const rows = sources.map((s) => ({
    sourceId: s.id,
    origin: s.deviceId ? 'koreader' : 'web',
    deviceId: s.deviceId,
    word: s.word,
    sourceTitle: s.sourceTitle,
    reportedAt: s.reportedAt,
    observedAt: s.observedAt,
    firstObservedAt: s.firstObservedAt,
    bookId: s.bookId,
    present: s.present,
    ...(o.context ? { contextCleared: s.contextCleared, selectedText: s.selectedText, before: s.before, after: s.after } : {}),
  }));
  const primary = rows[0];
  if (o.format === 'json')
    return (first ? '' : ',') + JSON.stringify({ ...rest, entryId: id, bookOrbitUrl: url, sources: rows, ...(o.notes ? { notes } : {}) });
  if (o.format === 'markdown') {
    const lines = [
      '## [' + escapeMd(entry.term) + '](' + url + ')',
      entry.language,
      entry.definition,
      entry.provider,
      ...(entry.meanings ?? []).filter((m) => !m.primary).flatMap((m) => [m.text, m.provider]),
      entry.tags.join(', '),
      o.notes ? notes : '',
    ];
    for (const src of rows) {
      if (src.sourceTitle) lines.push(src.sourceTitle);
      if (o.context && (src.before || src.after || src.selectedText))
        lines.push((src.before ?? '') + (src.selectedText ?? src.word) + (src.after ?? ''));
    }
    return (
      lines
        .filter(Boolean)
        .map((v, i) => (i === 0 ? v : escapeMd(v)))
        .join('\n\n') + '\n\n'
    );
  }
  const sep = o.format === 'csv' ? ',' : '\t';
  return (
    [
      id,
      entry.term,
      entry.language,
      entry.definition,
      entry.provider,
      entry.tags.join(', '),
      entry.favorite,
      entry.archived,
      entry.firstSeenAt,
      entry.updatedAt,
      url,
      rows.length,
      primary?.sourceTitle,
      primary?.bookId,
      primary?.selectedText,
      primary?.before,
      primary?.after,
      o.notes ? notes : '',
    ]
      .map((v) => cell(v, sep))
      .join(sep) + '\r\n'
  );
}
