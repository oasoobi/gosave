import { AdapterRegistry } from "./registry";
import { Fetcher } from "./fetcher";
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

  async scrape(input: string | URL): Promise<ScrapeResult> {
    const url = this.toUrl(input);
    const adapter = this.getAdapter(url);
    const document = await this.load(adapter, url);

    const items = await adapter.extract(document);

    return {
      adapterId: adapter.name,
      items,
      scrapedAt: new Date().toISOString(),
    };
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
      throw new Error(`No adapter found for ${url.hostname}`);
    }

    return adapter;
  }

  private async load(
    adapter: ScraperAdapter,
    url: URL,
  ): Promise<ScrapeDocument> {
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
        timeout: this.fetchOptions.timeout,
      });
    }

    // "auto" は現状 fetch として扱う
    return this.fetcher.load(url, this.fetchOptions);
  }
}
