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
export interface VocabularyEntry {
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
export interface VocabularyWrite {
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
}
export const VOCABULARY_ISSUES = [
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
export interface VocabularyInfo {
  toolsEnabled: boolean;
  total: number;
  devices: VocabularyOverview["devices"];
  books: VocabularyGroup[];
}
export interface VocabularyOverview {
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
  action: "tag" | "language" | "archive" | "restore" | "match";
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
  /** Only included when a detail page was requested. */
  items?: { word: string; language: string }[];
  nextPage?: number;
  day: string;
  timezone: string;
  count: number;
}
