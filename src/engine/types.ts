export interface ScrapedItem {
  id: string;
  title: string;
  pageUrl: string;       // play.php などのページURL
  mediaUrl?: string;     // 実際のメディアURL
  description?: string;
  image?: string;
  publishedAt?: string;
  mediaHeaders?: Record<string, string>; // 再生・ダウンロード時に必要なヘッダ
}

export interface ScrapeDocument {
  url: string;
  html: string;
  title: string;
  mode: "fetch" | "webview";
  responses?: CapturedResponse[];
  cookies?: Record<string, string>; // WebViewから取得したCookie
}

export interface ScrapeResult {
  adapterId: string;
  items: ScrapedItem[];
  scrapedAt: string;
}

export interface ScraperConfig {
  mode: "auto" | "fetch" | "webview";
  timeout?: number;
  headers?: Record<string, string>;
}

export type DownloadResolver = (
  destination: string
) => string;

export interface ScraperAdapter {
  hostname: string;
  name: string;
  mode: "auto" | "fetch" | "webview";
  webview?: WebViewRequirements;
  /** このアダプタのfetch時だけ追加するヘッダ（Engine全体のheadersより優先） */
  headers?: Record<string, string>;

  resolveDownloadUrl: DownloadResolver;

  matches(url: URL): boolean;

  extract(
    document: ScrapeDocument
  ): Promise<ScrapedItem[]>;
}

export interface LandPageConfig {
  hostname: string;
  domain: string;
  apiBase: string;
}

export interface CapturedResponse {
  url: string;
  status: number;
  body: string;
}

export interface WebViewRequirements {
  /** このURLの断片を含む通信の応答を取得対象にする */
  waitForResponse: string;
}
