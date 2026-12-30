import { and, eq, sql } from 'drizzle-orm';
import { VOCABULARY_DEFAULTS, type VocabularySettings } from '@bookorbit/types';
import { userPreferences as prefs, vocabularyEntries as e } from '../../db/schema';
import type { VocabDb, Access } from './vocabulary.repository';
const category = 'vocabulary';
export const sharing = ['context', 'counters', 'titles', 'dates'] as const;
export async function preferences(db: VocabDb, uid: number) {
  const [row] = await db
    .select({ data: prefs.data })
    .from(prefs)
    .where(and(eq(prefs.userId, uid), eq(prefs.category, category)));
  return { ...VOCABULARY_DEFAULTS, policyVersion: 0, ...(row?.data as VocabularySettings | undefined) };
}
export async function savePreferences(db: VocabDb, a: Access, settings: VocabularySettings) {
  return db.transaction(async (tx) => {
    const userId = a.uid;
    await tx.insert(prefs).values({ userId, category, data: {} }).onConflictDoNothing();
    await tx
      .select({ id: prefs.id })
      .from(prefs)
      .where(and(eq(prefs.userId, userId), eq(prefs.category, category)))
      .for('update');
    const prev = await preferences(tx, userId);
    const policyVersion = prev.policyVersion + Number(sharing.some((key) => prev[key] !== settings[key]));
    const data = { ...settings, defaultLanguage: settings.defaultLanguage.toLowerCase(), policyVersion };
    await tx
      .update(prefs)
      .set({ data })
      .where(and(eq(prefs.userId, userId), eq(prefs.category, category)));
    if (!settings.aiPassages || !settings.context || !['context', 'all-context'].includes(settings.strategy)) {
      await tx
        .update(e)
        .set({ work: 'canceled', workId: null, readyAt: null })
        .where(and(eq(e.userId, userId), eq(e.work, 'ai')));
    } else if (prev.resume !== settings.resume) {
      await tx
        .update(e)
        .set({ readyAt: settings.resume ? sql`now()` : null, workId: null })
        .where(and(eq(e.userId, userId), eq(e.work, 'ai')));
    }
    if (settings.autoExisting) await queueExisting(tx, a);
    return data;
  });
}
export async function queueExisting(db: VocabDb, a: Access) {
  await db
    .update(e)
    .set({ work: 'fill', task: null, readyAt: sql`now()`, workId: null })
    .where(
      and(
        a.visible,
        eq(e.archived, false),
        sql`(${e.work} is null or ${e.work} in ('done','failed','canceled')) and ${e.proposal} is null
 and ((${e.language}='' and ${e.languageOrigin}<>'manual') or (${e.definition}='' and ${e.definitionOrigin}<>'manual') or ${e.languageOrigin} in ('book','default') or ${e.definitionOrigin}='dictionary')
 and exists(select 1 from vocabulary_sources vs where vs.user_id=${a.uid} and vs.entry_id=${e.id} and vs.device_id is not null)`,
      ),
    );
}
