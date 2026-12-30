import { sql } from 'drizzle-orm';
import { boolean, foreignKey, index, integer, jsonb, pgTable, primaryKey, serial, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { books } from './books';
import type {
  VocabularyClassification,
  VocabularyEncounter,
  DictionaryProgress,
  VocabularyMeaning,
  VocabularyProposal,
  VocabularyFormat,
  VocabularyJob,
  VocabularyFilter,
} from '@bookorbit/types';
const owner = () =>
  integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' });
const time = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const id = () => uuid('id').primaryKey().defaultRandom();
export const vocabularyEntries = pgTable(
  'vocabulary_entries',
  {
    id: id(),
    userId: owner(),
    term: text('term').notNull(),
    searchForm: text('search_form').notNull(),
    classification: text('classification').$type<VocabularyClassification>().notNull().default('general'),
    // Derive the ordinary grouping key for every writer, including older KOReader imports.
    // This is an opaque lookup key. Access and review history always use the owned entry ID.
    groupId: uuid('group_id')
      .notNull()
      .generatedAlwaysAs(
        sql`case when classification='domain' then id else md5(user_id::text || ':' || lower(language) || ':' || search_form)::uuid end`,
      ),
    domains: text('domains').array().notNull().default([]),
    label: text('label').notNull().default(''),
    discoveryDay: text('discovery_day'),
    importedAt: time('imported_at'),
    approvalRequired: boolean('approval_required').notNull().default(false),
    encounters: jsonb('encounters').$type<VocabularyEncounter[]>().notNull().default([]),
    language: text('language').notNull().default(''),
    definition: text('definition').notNull().default(''),
    provider: text('provider').notNull().default(''),
    languageOrigin: text('language_origin').notNull().default('legacy'),
    definitionOrigin: text('definition_origin').notNull().default('legacy'),
    meanings: jsonb('meanings').$type<VocabularyMeaning[]>().notNull().default([]),
    proposal: jsonb('proposal').$type<VocabularyProposal>(),
    ignored: uuid('ignored').array().notNull().default([]),
    primaryOrigin: text('primary_origin').notNull().default('legacy'),
    task: text('task').$type<'language' | 'definitions' | 'both'>(),
    work: text('work').$type<'new' | 'fill' | 'refresh' | 'ai' | 'failed' | 'done' | 'canceled'>(),
    readyAt: time('ready_at'),
    workId: uuid('work_id'),
    inputKey: text('input_key'),
    notes: text('notes').notNull().default(''),
    tags: text('tags').array().notNull().default([]),
    favorite: boolean('favorite').notNull().default(false),
    archived: boolean('archived').notNull().default(false),
    revision: integer('revision').notNull().default(1),
    firstSeenAt: time('first_seen_at').defaultNow().notNull(),
    updatedAt: time('updated_at').defaultNow().notNull(),
  },
  (t) => [
    unique().on(t.userId, t.id),
    index('vocab_legacy_idx').on(t.definitionOrigin, t.id),
    index('vocab_queue_idx').on(t.work, t.readyAt, t.userId),
    index('vocab_progress_idx').on(t.userId, t.work),
    index('vocab_group_idx').on(t.userId, t.groupId, t.firstSeenAt),
    index('vocab_term_idx').on(t.userId, t.searchForm, t.language),
    index('vocab_added_idx').on(t.userId, t.archived, t.firstSeenAt, t.id),
    index('vocab_updated_idx').on(t.userId, t.updatedAt, t.id),
    index('vocab_search_idx').using('gin', t.searchForm.op('gin_trgm_ops')),
    index('vocab_definition_idx').using('gin', t.definition.op('gin_trgm_ops')),
    index('vocab_tags_idx').using('gin', t.tags),
  ],
);
export const vocabularySources = pgTable(
  'vocabulary_sources',
  {
    id: id(),
    userId: owner(),
    entryId: uuid('entry_id').notNull(),
    deviceId: text('device_id'),
    word: text('word').notNull(),
    sourceTitle: text('source_title'),
    selectedText: text('selected_text'),
    before: text('before_text'),
    after: text('after_text'),
    counter: integer('counter'),
    reportedAt: time('reported_at'),
    firstObservedAt: time('first_observed_at').defaultNow().notNull(),
    contextCleared: boolean('context_cleared').notNull().default(false),
    observedAt: time('observed_at').defaultNow().notNull(),
    present: boolean('present').notNull().default(true),
    missingRun: integer('missing_run'),
    bookId: integer('book_id').references(() => books.id, { onDelete: 'set null' }),
    matchedTitle: text('matched_title'),
    rejected: boolean('rejected').notNull().default(false),
  },
  (t) => [
    foreignKey({ columns: [t.userId, t.entryId], foreignColumns: [vocabularyEntries.userId, vocabularyEntries.id] }).onDelete('cascade'),
    unique('vocab_device_word').on(t.userId, t.deviceId, t.word),
    index('vocab_source_title_idx').using('gin', t.sourceTitle.op('gin_trgm_ops')),
    index('vocab_source_entry_idx').on(t.userId, t.entryId),
    index('vocab_source_book_idx').on(t.userId, t.bookId),
    index('vocab_missing_idx').on(t.userId, t.missingRun),
  ],
);
export const vocabularyDevices = pgTable(
  'vocabulary_devices',
  {
    userId: owner(),
    deviceId: text('device_id').notNull(),
    generation: integer('generation'),
    blocked: boolean('blocked').notNull().default(false),
    lastSync: time('last_sync'),
    initialAt: time('initial_at'),
    initialCount: integer('initial_count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deviceId] })],
);
export const vocabularyImports = pgTable(
  'vocabulary_imports',
  {
    generation: serial('generation').primaryKey(),
    userId: owner(),
    deviceId: text('device_id').notNull(),
    runId: text('run_id').notNull(),
    sequence: integer('sequence').notNull().default(0),
    digest: text('digest'),
    policyVersion: integer('policy_version').notNull().default(0),
    titles: boolean('titles').notNull().default(true),
    dates: boolean('dates').notNull().default(true),
    context: boolean('context').notNull(),
    counters: boolean('counters').notNull(),
    inserted: integer('inserted').notNull().default(0),
    updated: integer('updated').notNull().default(0),
    missing: integer('missing').notNull().default(0),
    startedAt: time('started_at').notNull().defaultNow(),
    completedAt: time('completed_at'),
  },
  (t) => [unique().on(t.userId, t.deviceId, t.runId), index('vocab_import_expiry_idx').on(t.startedAt)],
);
export const vocabularyJobs = pgTable(
  'vocabulary_jobs',
  {
    id: id(),
    userId: owner(),
    kind: text('kind').$type<'selection' | 'export' | 'bulk'>().notNull(),
    state: text('state').$type<VocabularyJob['state']>().notNull().default('running'),
    selectionId: uuid('selection_id'),
    filter: jsonb('filter').$type<VocabularyFilter>(),
    actionKey: text('action_key'),
    requestId: uuid('request_id'),
    format: text('format').$type<VocabularyFormat>(),
    total: integer('total').notNull().default(0),
    processed: integer('processed').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    expiresAt: time('expires_at').notNull(),
  },
  (t) => [unique().on(t.userId, t.id), unique().on(t.userId, t.requestId), index('vocab_job_expiry_idx').on(t.expiresAt)],
);
export const vocabularySelectionItems = pgTable(
  'vocabulary_selection_items',
  {
    userId: owner(),
    selectionId: uuid('selection_id').notNull(),
    entryId: uuid('entry_id').notNull(),
    revision: integer('revision').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.selectionId, t.entryId] }),
    foreignKey({ columns: [t.userId, t.selectionId], foreignColumns: [vocabularyJobs.userId, vocabularyJobs.id] }).onDelete('cascade'),
  ],
);

export const vocabularyRemovals = pgTable(
  'vocabulary_removals',
  {
    userId: owner(),
    entryId: uuid('entry_id').notNull(),
    revision: integer('revision').notNull(),
    removedAt: time('removed_at').defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.entryId] })],
);

export const vocabularyDictionaries = pgTable(
  'vocabulary_dictionaries',
  {
    id: id(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    language: text('language').notNull(),
    version: text('version').notNull(),
    metadata: jsonb('metadata').$type<{
      format: string;
      synonyms: number;
      width: number;
      edition?: string;
      revision?: string;
      staging?: string;
      archive?: boolean;
      source?: string;
      validator?: string;
      checkedAt?: string;
      checkError?: string;
      updateAvailable?: boolean;
      updateError?: string;
      progress?: DictionaryProgress;
    }>(),
    indexingError: text('indexing_error'),
    leaseUntil: time('lease_until'),
    words: integer('words').notNull().default(0),
    ready: boolean('ready').notNull().default(false),
    createdAt: time('created_at').defaultNow().notNull(),
  },
  (t) => [index('vocab_dictionary_owner').on(t.userId)],
);
export const vocabularyHeadwords = pgTable(
  'vocabulary_headwords',
  {
    dictionaryId: uuid('dictionary_id')
      .notNull()
      .references(() => vocabularyDictionaries.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    word: text('word').notNull(),
    senses: jsonb('senses').$type<string[]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.dictionaryId, t.ordinal] }), index('vocab_lookup_idx').on(t.dictionaryId, t.word)],
);

export const vocabularyVaults = pgTable(
  'vocabulary_vaults',
  {
    userId: owner(),
    vaultId: uuid('vault_id').notNull(),
    revision: integer('revision').notNull().default(1),
    disabled: text('disabled').array().notNull().default([]),
  },
  (t) => [primaryKey({ columns: [t.userId, t.vaultId] })],
);

export const vocabularyOperations = pgTable(
  'vocabulary_operations',
  {
    userId: owner(),
    vaultId: uuid('vault_id').notNull(),
    operationId: uuid('operation_id').notNull(),
    captureId: uuid('capture_id'),
    digest: text('digest').notNull(),
    entryId: uuid('entry_id').notNull(),
    groupId: uuid('group_id').notNull(),
    revision: integer('revision').notNull(),
    createdAt: time('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.vaultId, t.operationId] }), unique().on(t.userId, t.vaultId, t.captureId)],
);
