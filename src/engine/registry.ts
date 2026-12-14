import type { ScraperAdapter } from "./types";

export class AdapterRegistry {
  private adapters = new Map<string, ScraperAdapter>();

  register(adapter: ScraperAdapter) {
    if (this.adapters.has(adapter.hostname)) {
      throw new Error(
        `Adapter already registered: ${adapter.hostname}`
      );
    }

    this.adapters.set(adapter.hostname, adapter);
  }

  resolve(url: URL): ScraperAdapter | undefined {
    return [...this.adapters.values()].find(
      adapter => adapter.matches(url)
    );
  }

  getAll(): ScraperAdapter[] {
    return [...this.adapters.values()];
  }
}
