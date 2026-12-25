export type ArticleDetectionSource = "saved" | "webpage";
export type ArticleDetectionState = "queued" | "review" | "approved" | "rejected" | "unknown";
export interface ArticleEvidence {
  detectorVersion?: number;
  source: ArticleDetectionSource;
  paragraph: string;
  excerpts: string[];
  crop?: string;
}
export interface ArticleDetectionItem {
  bookId: number;
  title: string;
  key: string;
  state: ArticleDetectionState;
  reason: string | null;
  names: string[];
  credit: string | null;
  evidence: ArticleEvidence;
  matches: { id: number; name: string }[];
}
export interface ArticleDetectionPage {
  items: ArticleDetectionItem[];
  more: boolean;
}
