import { AdapterRegistry } from "./registry";
import { Fetcher } from "./fetcher";
import { NoAdapterError } from "./errors";
import type { FetchOptions } from "./fetcher";
import type { WebViewLoader } from "./webview-loader";
import type {
  ScrapeDocument,
  ScrapeResult,
  ScraperAdapter,
} from "./types";

export interface ScraperEngineOptions {
  registry: AdapterRegistry;
  fetcher?: Fetcher;
  fetchOptions?: FetchOptions;
  webViewLoader?: WebViewLoader;
}

export interface ScrapeOptions {
  /** レジストリを使わず、このアダプタで取得する（未対応サイトの手動選択用） */
  adapter?: ScraperAdapter;
}

export class ScraperEngine {
  private readonly registry: AdapterRegistry;
  private readonly fetcher: Fetcher;
  private readonly fetchOptions: FetchOptions;
  private readonly webViewLoader?: WebViewLoader;

  constructor(options: ScraperEngineOptions) {
    this.registry = options.registry;
    this.fetcher = options.fetcher ?? new Fetcher();
    this.fetchOptions = options.fetchOptions ?? {};
    this.webViewLoader = options.webViewLoader;
  }

  async scrape(
    input: string | URL,
    options: ScrapeOptions = {},
  ): Promise<ScrapeResult> {
    const url = this.toUrl(input);
    const adapter = options.adapter ?? this.getAdapter(url);
    const document = await this.load(adapter, url);

    const items = await adapter.extract(document);

    return {
      adapterId: adapter.name,
      items,
      scrapedAt: new Date().toISOString(),
    };
  }

  /** 実行中のみ有効なアダプタを追加する（同じhostnameが既にあれば何もしない） */
  registerAdapter(adapter: ScraperAdapter): void {
    const exists = this.registry
      .getAll()
      .some((a) => a.hostname === adapter.hostname);

    if (!exists) this.registry.register(adapter);
  }

  resolveDownloadUrl(
    pageUrl: string | URL,
    destination: string,
  ): string {
    const adapter = this.getAdapter(this.toUrl(pageUrl));
    return adapter.resolveDownloadUrl(destination);
  }

  private toUrl(input: string | URL): URL {
    if (input instanceof URL) return input;

    try {
      return new URL(input);
    } catch {
      throw new Error(`Invalid URL: ${input}`);
    }
  }

  private getAdapter(url: URL): ScraperAdapter {
    const adapter = this.registry.resolve(url);

    if (!adapter) {
      throw new NoAdapterError(url.hostname);
    }

    return adapter;
  }

  private async load(
    adapter: ScraperAdapter,
    url: URL,
  ): Promise<ScrapeDocument> {
    if (adapter.mode === "direct") {
      // ページHTMLを取りに行かず、URLだけをアダプタの extract に渡す。
      // 共有URLからトークンを取り出して API を直接叩くタイプ（例: Linkex）向け。
      return {
        url: url.toString(),
        html: "",
        title: "",
        mode: "fetch",
      };
    }

    if (adapter.mode === "webview") {
      if (!this.webViewLoader) {
        throw new Error(
          `webViewLoader is not configured: ${adapter.name}`,
        );
      }

      const needle = adapter.webview?.waitForResponse;

      if (!needle) {
        throw new Error(
          `adapter.webview.waitForResponse is required: ${adapter.name}`,
        );
      }

      return this.webViewLoader.load(url, {
        captureUrlIncludes: needle,
        timeout: adapter.webview?.timeoutMs ?? this.fetchOptions.timeout,
      });
    }

    // "auto" は現状 fetch として扱う
    return this.fetcher.load(url, {
      ...this.fetchOptions,
      headers: {
        ...this.fetchOptions.headers,
        ...adapter.headers,
      },
    });
  }
}
