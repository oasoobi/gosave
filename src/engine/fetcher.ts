
import type { ScrapeDocument } from "./types";

export interface FetchOptions {
  timeout?: number;
  headers?: Record<string, string>;
}

export class Fetcher {
  async load(
    url: URL,
    options: FetchOptions = {}
  ): Promise<ScrapeDocument> {
    const controller = new AbortController();

    const timeout = setTimeout(
      () => controller.abort(),
      options.timeout ?? 15000
    );

    try {
      const response = await fetch(url.toString(), {
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0",
          ...options.headers,
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(
          `HTTP ${response.status}: ${response.statusText}`
        );
      }

      const html = await response.text();

      const title =
        html.match(/<title[^>]*>(.*?)<\/title>/is)?.[1]
          ?.trim() ?? "";

      return {
        url: response.url || url.toString(),
        html,
        title,
        mode: "fetch",
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
