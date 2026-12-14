import { extractGofileEarth } from "@/engine/extractors/gofile-earth";
import type { ScraperAdapter } from "@/engine/types";

export interface EarthPageAdapterConfig {
  hostname: string;
  name: string;
}

export function createEarthPageAdapter(
  config: EarthPageAdapterConfig
): ScraperAdapter {
  const { hostname, name } = config;

  return {
    hostname,
    name,
    mode: "fetch",

    matches: (url) =>
      url.hostname === hostname ||
      url.hostname === `www.${hostname}`,

    resolveDownloadUrl: (destination) =>
      destination,

    extract: async (document) =>
      extractGofileEarth(document, new URL(document.url)),
  };
}
