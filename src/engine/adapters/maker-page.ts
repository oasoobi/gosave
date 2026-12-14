import { downloadResolvers } from "@/engine/download-resolver";
import { extractMakerPage } from "@/engine/extractors/maker-page";
import type { ScraperAdapter } from "@/engine/types";

export interface MakerPageAdapterConfig {
  hostname: string;
  name: string;
}

export function createMakerPageAdapter(
  config: MakerPageAdapterConfig
): ScraperAdapter {
  const resolveDownloadUrl = (destination: string) =>
    downloadResolvers.queryParameter(
      destination,
      "download",
      "1"
    );

  return {
    hostname: config.hostname,
    name: config.name,
    mode: "fetch",

    matches: (url: URL) =>
      url.hostname === config.hostname,

    resolveDownloadUrl,

    async extract(document) {
      const data = extractMakerPage(document.html);

      return data.items.map((item, index) => ({
        id: `${data.createdAt}-${index}`,
        title: item.name,
        pageUrl: item.destination,
        mediaUrl: resolveDownloadUrl(item.destination),
        image: item.thumbnail,
        publishedAt: item.createdAt,
        description: item.size,
      }));
    },
  };
}
