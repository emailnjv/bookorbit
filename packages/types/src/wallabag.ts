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
export interface Article extends ArticleState {
  bookId: number;
  fileId: number;
  title: string;
}
export interface ArticlePage {
  articles: Article[];
  hasMore: boolean;
  status: null | {
    url: string;
    lastSync: string | null;
    running: boolean;
    processed: number;
    failed: number;
    total: number;
    error: string | null;
  };
}
