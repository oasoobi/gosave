import { createLandPageClient } from "@/engine/clients/land-page";
import { extractLandPage } from "@/engine/extractors/land-page";
import type { ScraperAdapter } from "@/engine/types";

export interface LandPageAdapterConfig {
  hostname: string;
  name: string;
  apiBase: string;
  domain: string;
}

export function createLandPageAdapter(
  config: LandPageAdapterConfig
): ScraperAdapter {
  const { hostname, name, apiBase, domain } = config;
  const client = createLandPageClient({ apiBase, domain });

  return {
    hostname,
    name,
    mode: "fetch",

    matches: (url: URL) =>
      url.hostname === hostname ||
      url.hostname === `www.${hostname}`,

    resolveDownloadUrl: (destination: string) =>
      destination,

    extract: async (document) =>
      extractLandPage(new URL(document.url), client),
  };
}
