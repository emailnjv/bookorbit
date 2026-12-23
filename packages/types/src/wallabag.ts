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
