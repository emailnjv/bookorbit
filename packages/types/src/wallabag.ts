export interface ArticleState {
  archived: boolean;
  favorite: boolean;
  tags: string[];
}
export interface WallabagLogin {
  url: string;
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
}
export interface ArticleSource {
  url: string | null;
  authors: string[];
  publishedAt: string | null;
  site: string | null;
  language: string | null;
}
export type ArticleJob = "queued" | "running" | "ready" | "review" | "failed" | "cancelled";
export interface ArticleReplacement {
  token: string;
  text: string;
  positions: { id: number; quote: string; matches: number[] }[];
  resume: { percentage: number; matched: number | null } | null;
  blocked: boolean;
}
export interface Article extends ArticleState {
  contentType?: "article";
  libraryId?: number;
  publisher?: string | null;
  publisherId?: number | null;
  suggestedPublisher?: string | null;
  authors?: { id: number; name: string }[];
  collections?: { id: number; name: string }[];
  coverUpdatedAt?: string | null;
  description?: string | null;
  language?: string | null;
  publishedDate?: string | null;
  epubVersion?: string | null;
  epubReady?: boolean;
  job?: ArticleJob;
  lockedFields?: string[];
  authorAmbiguous?: boolean;
  source?: ArticleSource | null;
  bookId: number;
  fileId: number;
  title: string;
}
export interface ArticlePage {
  articles: Article[];
  hasMore: boolean;
  status: null | {
    jobs?: Partial<Record<ArticleJob, number>>;
    paused?: boolean;
    url: string;
    lastSync: string | null;
    running: boolean;
    processed: number;
    failed: number;
    total: number;
    error: string | null;
  };
}

export const articleStates = ["all", "unread", "inProgress", "archived"] as const;
export type ArticleFilterState = (typeof articleStates)[number];
export const articleSorts = ["added", "title", "author", "publisher", "published", "lastRead", "progress", "minutes"] as const;
export interface ArticleFilters {
  state?: ArticleFilterState;
  favoritesOnly?: boolean;
  q?: string;
  author?: string;
  publisher?: string;
  site?: string;
  tag?: string;
  collectionId?: number;
  language?: string;
  addedFrom?: string;
  addedTo?: string;
  publishedFrom?: string;
  publishedTo?: string;
  minProgress?: number;
  maxProgress?: number;
  minMinutes?: number;
  maxMinutes?: number;
  highlights?: boolean;
  job?: ArticleJob;
}
export interface ArticleBrowseRequest extends ArticleFilters {
  sort?: (typeof articleSorts)[number];
  direction?: "asc" | "desc";
  offset?: number;
  selectionId?: string;
}
export interface LibraryArticle extends Article {
  readingState: Exclude<ArticleFilterState, "all">;
  progress: number;
  addedAt: string;
  lastReadAt: string | null;
  readingMinutes: number | null;
  firstPage: string | null;
  previewPending: boolean;
  useFirstPage: boolean;
  selected: boolean;
}
export interface ArticleBrowsePage {
  articles: LibraryArticle[];
  counts: Record<ArticleFilterState, number>;
  letters: Record<string, number>;
  total: number;
  pageSize: number;
}
export const articleActions = [
  "archive",
  "unarchive",
  "favorite",
  "unfavorite",
  "addTags",
  "removeTags",
  "addCollections",
  "removeCollections",
] as const;
export interface ArticleBulkChange {
  action: (typeof articleActions)[number];
  tags?: string[];
  collectionIds?: number[];
}
export interface ArticleSelection {
  id: string;
  total: number;
}
export interface ArticleBulkProgress {
  processed: number;
  succeeded: number;
  skipped: number;
  failed: number;
  done: boolean;
}
export interface ArticleExportPreview {
  eligible: number;
  skipped: number;
  bytes: number;
}
