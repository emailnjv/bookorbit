export interface VocabularySnapshot {
  word: string;
  sourceTitle?: string;
  reportedAt?: number;
  selectedText?: string;
  before?: string;
  after?: string;
  counter?: number;
}
export interface VocabularyBook {
  language?: string | null;
  bookId: number;
  title: string;
  author: string | null;
  article: boolean;
}
export interface VocabularySource {
  id: string;
  deviceId: string | null;
  word: string;
  sourceTitle: string | null;
  selectedText: string | null;
  before: string | null;
  after: string | null;
  reportedAt: string | null;
  observedAt: string;
  firstObservedAt: string;
  contextCleared: boolean;
  counter: number | null;
  present: boolean;
  bookId: number | null;
  matchedTitle: string | null;
  rejected: boolean;
  book?: VocabularyBook;
  candidates?: VocabularyBook[];
}
export type VocabularyClassification = "general" | "technical" | "domain";
export interface VocabularyEncounter {
  encounterId: string;
  date: string;
  kind: "book" | "article" | "video" | "conversation" | "other";
  title?: string;
  url?: string;
  page?: string;
  offsetSeconds?: number;
  excerpt?: string;
}
export interface VocabularyConcept {
  classification?: VocabularyClassification;
  domains?: string[];
  label?: string;
  encounters?: VocabularyEncounter[];
}
export interface VocabularyEntry extends VocabularyConcept {
  groupId?: string;
  discoveryDay?: string;

  meanings?: VocabularyMeaning[];
  proposal?: VocabularyProposal | null;
  languageOrigin?: string;
  definitionOrigin?: string;
  primaryOrigin?: string;

  id: string;
  term: string;
  language: string;
  definition: string;
  provider: string;
  notes: string;
  tags: string[];
  archived: boolean;
  favorite: boolean;
  firstSeenAt: string;
  updatedAt: string;
  revision: number;
  sources: VocabularySource[];
}
export interface VocabularyWrite extends VocabularyConcept {
  meanings?: VocabularyMeaning[];
  term: string;
  language: string;
  definition: string;
  provider: string;
  notes: string;
  tags: string[];
  favorite: boolean;
  archived: boolean;
}
export interface VocabularyEdit extends Partial<VocabularyWrite> {
  revision: number;
  sourceId?: string;
  bookId?: number;
  reject?: boolean;
  targetId?: string;
  targetRevision?: number;
  ignoreDuplicate?: string;
  decision?: "accept" | "dismiss";
}
export const VOCABULARY_ISSUES = [
  "review",
  "undefined",
  "unmatched",
  "unknown",
  "missing",
  "duplicates",
  "context",
  "defined",
  "matched",
  "ambiguous",
] as const;
export type VocabularyIssue = (typeof VOCABULARY_ISSUES)[number];
export interface VocabularyFilter {
  q?: string;
  language?: string;
  tag?: string;
  bookId?: number;
  deviceId?: string;
  favorite?: boolean;
  archived?: boolean;
  issue?: VocabularyIssue;
  also?: VocabularyIssue[];
  from?: string;
  until?: string;
  ids?: string[];
}
export interface VocabularyQuery extends VocabularyFilter {
  cursor?: string;
  limit?: number;
  timezone?: string;
  grain?: "day" | "week" | "month";
  groupPage?: number;
}
export interface VocabularyImportStart {
  schemaVersion: 1;
  runId: string;
  titles?: boolean;
  dates?: boolean;
  policyVersion?: number;
  consent: boolean;
  context: boolean;
  counters: boolean;
}
export interface VocabularyBatch {
  sequence: number;
  rows?: VocabularySnapshot[];
  missing?: string[];
}
export interface VocabularyComplete {
  sequence: number;
  clean: boolean;
  confirmDrop: boolean;
}
export interface VocabularyReceipt {
  generation: number;
  sequence: number;
  inserted: number;
  updated: number;
  missing: number;
  complete: boolean;
  maxRows: number;
  maxBytes: number;
}
export interface VocabularyPage {
  items: VocabularyEntry[];
  nextCursor: string | null;
}
export interface VocabularyGroup {
  value: string;
  label: string;
  count: number;
}
export interface VocabularyDictionaryNotice {
  source: string;
  reason: "blocked" | "limited" | "unavailable" | "index";
  retryAt?: string;
  snapshot?: boolean;
}
export interface VocabularyLookup {
  meanings: VocabularyMeaning[];
  failed: boolean;
  available: boolean;
  notices: VocabularyDictionaryNotice[];
}
export interface VocabularyInfo {
  notices?: VocabularyDictionaryNotice[];
  toolsEnabled: boolean;
  total: number;
  devices: VocabularyOverview["devices"];
  books: VocabularyGroup[];
}
export interface VocabularyOverview {
  acquired?: number;
  encounters?: number;
  total: number;
  archived: number;
  hasMore: boolean;
  defined: number;
  context: number;
  matched: number;
  unknown: number;
  duplicates: number;
  missing: number;
  ambiguous: number;
  groups: Record<"languages" | "tags" | "books" | "devices" | "days", VocabularyGroup[]>;
  devices: {
    deviceId: string;
    lastSync: string | null;
    words: number;
    entries: number;
    initialCount: number;
    context: number;
    initialAt: string | null;
    blocked: boolean;
  }[];
}
export const VOCABULARY_FORMATS = ["json", "csv", "tsv", "markdown"] as const;
export type VocabularyFormat = (typeof VOCABULARY_FORMATS)[number];
export interface VocabularySelection {
  id: string;
  total: number;
  sample: string[];
  missingLanguages?: number;
  missingDefinitions?: number;
  expiresAt: string;
}
export interface VocabularyJob {
  id: string;
  state: "running" | "ready" | "canceled" | "failed";
  processed: number;
  skipped: number;
  total: number;
  format: VocabularyFormat | null;
  expiresAt: string;
}
export interface VocabularyBulk {
  selectionId: string;
  action: "tag" | "language" | "archive" | "restore" | "match" | "fill";
  value?: string;
  requestId: string;
}
export interface VocabularyExport {
  selectionId: string;
  format: VocabularyFormat;
  notes: boolean;
  context: boolean;
}

export const VOCABULARY_WIDGET_LISTS = [
  "favorite",
  "tag",
  "book",
  "author",
  "language",
  "context",
  "undefined",
  "unknown",
  "unmatched",
  "duplicates",
  "defined",
] as const;
export interface VocabularyWidgetList {
  kind: (typeof VOCABULARY_WIDGET_LISTS)[number];
  value?: string;
  seed?: string;
  notes?: boolean;
  page?: number;
}
export interface VocabularyWidgetsRequest {
  schemaVersion: 1;
  inbox?: boolean;
  languages?: boolean;
  monthStart?: number;
  lists?: VocabularyWidgetList[];
}
export interface VocabularyWidgetWord {
  word: string;
  definition: string;
  provider: string;
  language: string;
  notes?: string;
  sourceTitle?: string;
  bookId?: number;
  author?: string;
  before?: string;
  after?: string;
  selectedText?: string;
}
export interface VocabularyWidgetsResponse {
  schemaVersion: 1;
  inbox?: Record<"undefined" | "unmatched" | "unknown" | "duplicates" | "any", number>;
  languages?: { language: string; count: number; defined: number; added: number }[];
  lists: { rows: VocabularyWidgetWord[]; total: number; defined: number; added: number }[];
}

export type VocabularySyncSource = Omit<VocabularySource, "id" | "selectedText" | "before" | "after" | "candidates" | "counter"> &
  Partial<Pick<VocabularySource, "selectedText" | "before" | "after">> & {
    sourceId: string;
    origin: "koreader" | "web";
    hasContext: boolean;
  };

export type VocabularySyncEntry = Omit<VocabularyEntry, "id" | "sources" | "definition" | "provider" | "notes"> &
  Partial<Pick<VocabularyEntry, "definition" | "provider" | "notes">> & {
    entryId: string;
    hasDefinition: boolean;
    sources: VocabularySyncSource[];
  };

export interface VocabularySyncPage {
  schemaVersion: 1;
  accountId: string;
  fields: { notes: boolean; context: boolean };
  entries: VocabularySyncEntry[];
  nextCursor: string | null;
}

export interface VocabularySyncStatus {
  schemaVersion: 1;
  accountId: string;
  entries: ({ entryId: string; state: "active" | "archived" | "removed"; revision: number } | { entryId: string; state: "unavailable" })[];
}

export interface VocabularyDaySummary {
  meanings?: number;
  encounters?: number;
  /** Only included when a detail page was requested. */
  items?: { word: string; language: string; groupId?: string; label?: string }[];
  nextPage?: number;
  day: string;
  timezone: string;
  count: number;
}

export interface VocabularyMeaning {
  id?: string;
  text: string;
  provider: string;
  primary: boolean;
  partOfSpeech?: string;
}
export interface VocabularyProposal {
  conflict?: string;
  meanings?: VocabularyMeaning[];
  language?: string;
}
export interface VocabularySettings {
  defaultLanguage: string;
  titles: boolean;
  dates: boolean;
  context: boolean;
  counters: boolean;
  strategy: "all-context" | "all" | "first" | "context" | "review" | "off";
  fallback: "all" | "first" | "review" | "blank";
  combination: "local" | "first" | "merge";
  order: string[];
  disabled: string[];
  autoExisting: boolean;
  refresh: "auto" | "missing" | "review";
  duplicates: "review" | "separate" | "link";
  aiPassages: boolean;
  resume: boolean;
  maxRequests: number;
  maxDollars: number;
}
export const VOCABULARY_DEFAULTS: VocabularySettings = {
  defaultLanguage: "",
  titles: true,
  dates: true,
  context: true,
  counters: true,
  strategy: "all-context",
  fallback: "all",
  combination: "local",
  order: [],
  disabled: ["free", "wiktionary"],
  autoExisting: false,
  refresh: "auto",
  duplicates: "review",
  aiPassages: false,
  resume: true,
  maxRequests: 300,
  maxDollars: 1,
};
export const vocabularyCatalog = [
  { language: "en", name: "English", size: 62, edition: "full" },
  { language: "en", name: "English", size: 50, edition: "noetym" },
  { language: "fr", name: "French", size: 40, edition: "full" },
  { language: "de", name: "German", size: 19, edition: "full" },
  { language: "es", name: "Spanish", size: 13, edition: "full" },
].map((entry) => ({
  ...entry,
  id: entry.language + "-" + entry.edition,
  url:
    "https://www.reader-dict.com/file/" +
    entry.language +
    "/dict-" +
    entry.language +
    "-" +
    entry.language +
    (entry.edition === "full" ? "" : "-noetym") +
    ".zip",
}));

export interface DictionaryProgress {
  phase: "Queued" | "Downloading" | "Extracting" | "Indexing";
  completed?: number;
  total?: number;
}
export interface VocabularyDictionary {
  aliases?: number;
  edition?: string;
  progress?: DictionaryProgress;
  catalogId?: string;
  revision?: string;
  checkedAt?: string;
  checkError?: string;
  updateAvailable?: boolean;
  updateError?: string;

  id: string;
  name: string;
  language: string;
  scope: "personal" | "shared" | "online";
  words: number;
  version: string;
  ready: boolean;
  error?: string | null;
}
export interface VocabularyProgress {
  notices?: VocabularyDictionaryNotice[];
  olderBlanks: number;
  queued: number;
  pending: number;
  failed: number;
  review: number;
  processed: number;
  canceled: number;
  ai: { available: boolean; priced: boolean; requests: number; dollars: number; budget: number; limit: number; reset: string };
}
