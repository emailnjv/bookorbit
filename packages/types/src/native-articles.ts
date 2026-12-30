export type ReportFormat = "markdown" | "html";
export type ReportStatus = "queued" | "processing" | "ready" | "failed";
export interface ReportSubmission {
  title: string;
  source: string;
  format: ReportFormat;
  body: string;
  deliveryId: string;
  seriesKey?: string;
  seriesName?: string;
  issueDate?: string;
  sourceUrl?: string;
  issueId?: number;
}
export interface ReportReceipt {
  importId: string;
  issueId: number;
  edition: number;
  url: string;
  status: ReportStatus;
  result: "issue_created" | "edition_added" | "unchanged";
  warnings: string[];
}
export interface ReportSeries {
  key: string;
  name: string;
}
export interface ReportListItem {
  bookId: number;
  title: string;
  source: string;
  issueId: number | null;
  series: string | null;
  issueDate: string | null;
  edition: number;
  editions: number;
  status: ReportStatus;
  archived: boolean;
  favorite: boolean;
  progress: number | null;
}
export interface ReportEdition extends ReportListItem {
  fileId: number | null;
  current: boolean;
  warnings: string[];
  sourceUrl: string | null;
  importId: string;
  submittedAt: string;
}
export interface ReportCredential {
  id: number;
  name: string;
  seriesKey: string | null;
  createSeries: boolean;
  expiresAt: string;
}
export interface ReportPreview {
  html: string;
  warnings: string[];
  title?: string;
  body?: string;
  format?: ReportFormat;
}
export interface ReportBrowse {
  before?: number;
  search?: string;
  filter?: "all" | "unread" | "archived" | "favorite";
  origin?: "all" | "native" | "wallabag";
  seriesKey?: string;
}
export interface ReportPage {
  items: ReportListItem[];
  nextBefore: number | null;
}
export const REPORT_BYTES = 512 * 1024;
