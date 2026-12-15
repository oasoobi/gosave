import { extractClipsPage } from "@/engine/extractors/clips-page";
import type { ScraperAdapter } from "@/engine/types";

export interface ClipsPageAdapterConfig {
  hostname: string;
  name: string;
}

// モバイル表示でだけ clips が出力されるため、モバイルUAで取得する
const MOBILE_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
};

export function createClipsPageAdapter(
  config: ClipsPageAdapterConfig
): ScraperAdapter {
  const { hostname, name } = config;

  return {
    hostname,
    name,
    mode: "fetch",
    headers: MOBILE_HEADERS,

    matches: (url: URL) =>
      url.hostname === hostname ||
      url.hostname === `www.${hostname}`,

    resolveDownloadUrl: (destination: string) => destination,

    extract: async (document) => extractClipsPage(document),
  };
}
