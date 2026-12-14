import type { ScrapeDocument } from "./types";

export interface WebViewLoadOptions {
  /** この文字列を含むURLへの通信の応答を取得する */
  captureUrlIncludes: string;
  timeout?: number;
}

export interface WebViewLoader {
  load(
    url: URL,
    options: WebViewLoadOptions,
  ): Promise<ScrapeDocument>;
}
