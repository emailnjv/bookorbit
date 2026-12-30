import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { VocabularyMeaning, VocabularyEdit } from '@bookorbit/types';
import type { Entry } from './vocabulary.repository';
export function meaningList(row: Pick<Entry, 'definition' | 'provider' | 'meanings'>): VocabularyMeaning[] {
  return row.meanings.length ? row.meanings : row.definition ? [{ text: row.definition, provider: row.provider, primary: true }] : [];
}
export function mirror(input: VocabularyMeaning[]) {
  const meanings = input.map((m) => ({ ...m, id: m.id ?? randomUUID() }));
  if (new Set(meanings.map((m) => m.id)).size !== meanings.length) throw new BadRequestException('Duplicate definition ID');
  const primary = meanings.find((m) => m.primary);
  if (
    meanings.length > 256 ||
    meanings.filter((m) => m.primary).length !== Number(meanings.length > 0) ||
    Buffer.byteLength(JSON.stringify(meanings)) > 400000
  )
    throw new BadRequestException('Choose one primary meaning and keep the entry under 400 KB');
  return { meanings, definition: primary?.text ?? '', provider: primary?.provider ?? '' };
}
export function manualChanges(row: Entry, input: Partial<VocabularyEdit>) {
  const patch: Partial<Entry> = {};
  if (input.decision) {
    if (!row.proposal) throw new BadRequestException('No pending suggestions');
    if (input.decision === 'accept') {
      if (row.proposal.meanings) Object.assign(patch, mirror(row.proposal.meanings), { definitionOrigin: 'manual' });
      if (row.proposal.language) Object.assign(patch, { language: row.proposal.language, languageOrigin: 'manual' });
    }
    patch.proposal = null;
  }
  if (input.language !== undefined && input.language.toLowerCase() !== row.language)
    Object.assign(patch, { language: input.language.toLowerCase(), languageOrigin: 'manual', proposal: null });
  const old = meaningList(row);
  if (input.meanings !== undefined) {
    if (
      input.meanings.length !== old.length ||
      input.meanings.some(
        (m, i) => m.partOfSpeech !== old[i].partOfSpeech || m.primary !== old[i].primary || m.text !== old[i].text || m.provider !== old[i].provider,
      )
    )
      Object.assign(patch, mirror(input.meanings), { definitionOrigin: 'manual', proposal: null });
  } else if (
    (input.definition !== undefined && input.definition !== row.definition) ||
    (input.provider !== undefined && input.provider !== row.provider)
  ) {
    const text = input.definition ?? row.definition;
    const provider = input.provider ?? row.provider;
    const list = old.filter((m) => !m.primary);
    if (text)
      list.splice(
        Math.max(
          0,
          old.findIndex((m) => m.primary),
        ),
        0,
        { ...old.find((m) => m.primary), text, provider, primary: true },
      );
    else if (list.length) list[0] = { ...list[0], primary: true };
    Object.assign(patch, mirror(list), { definitionOrigin: 'manual', proposal: null });
  }
  return patch;
}
export function languageFromBook(input?: string | null) {
  const value = input?.trim().toLowerCase().replaceAll('_', '-') ?? '';
  return value.length <= 40 && /^[a-z]{2,3}(-[a-z0-9]{1,8})*$/.test(value) && !['und', 'mul', 'zxx'].includes(value) ? value : '';
}
