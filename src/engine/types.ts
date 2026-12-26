export interface ScrapedItem {
  id: string;
  title: string;
  pageUrl: string;       // play.php などのページURL
  mediaUrl?: string;     // 実際のメディアURL
  /**
   * mediaUrl を持たない項目を、再生・ダウンロード直前に遅延解決するための参照情報。
   * auth_key 付きの直リンクURLを永続化しないため、抽出時は mediaUrl ではなくこちらを入れる。
   */
  mediaSource?: MediaSource;
  description?: string;
  image?: string;
  publishedAt?: string;
  mediaHeaders?: Record<string, string>; // 再生・ダウンロード時に必要なヘッダ
  /**
   * 共有フォルダ内のファイルが属するフォルダ名の並び（ルートからの順）。
   * ルート直下のファイルやフォルダの概念がないサイトでは未指定。
   * 値がある項目だけをフォルダ分けして表示する。
   */
  folderPath?: string[];
}

/** Linkex の共有トークンとファイルID（直リンクは /file/get で都度解決する） */
export interface LinkexMediaSource {
  provider: "linkex";
  shareToken: string;
  fileId: string;
}

/** Ecloud の共有コード（直リンクは info_by_links で都度解決する） */
export interface EcloudMediaSource {
  provider: "ecloud";
  /** 共有コード / landingPage（externalLinks） */
  linkId: string;
}

/** 遅延解決が必要なメディアの参照情報（将来のプロバイダ追加は union に足す） */
export type MediaSource = LinkexMediaSource | EcloudMediaSource;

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
  /**
   * - "fetch" / "auto": ページHTMLを取得して extract に渡す
   * - "webview": WebView で通信をキャプチャして extract に渡す
   * - "direct": ページHTMLを取得せず、URL だけを extract に渡す（APIを直接叩くタイプ）
   */
  mode: "auto" | "fetch" | "webview" | "direct";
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
  /** 応答待ちのタイムアウト（ミリ秒）。未指定なら Engine の fetchOptions.timeout に従う */
  timeoutMs?: number;
}
