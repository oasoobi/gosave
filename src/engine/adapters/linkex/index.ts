import {
  createLinkexClient,
  type LinkexClient,
} from "@/engine/clients/linkex";
import {
  extractLinkexShare,
  parseLinkexShareToken,
  type LinkexExtractOptions,
} from "@/engine/extractors/linkex";
import type { ScraperAdapter } from "@/engine/types";

export interface LinkexAdapterOptions extends LinkexExtractOptions {
  /** テスト用に差し替えられる Linkex クライアント */
  client?: LinkexClient;
}

const SHARE_HOSTNAMES = new Set(["linkex.io", "www.linkex.io"]);

/**
 * Linkex（linkex.io / www.linkex.io）の /f/<share_token> 共有ページ用アダプタ。
 *
 * mode: "direct" によりページ HTML は取りに行かず、URL から share_token を取り出して
 * prod.linkex.io の非公式 API を直接叩く。動画の直リンクは抽出時には解決せず、
 * 再生・ダウンロード直前に /file/get を呼ぶ。
 */
export function createLinkexAdapter(
  options: LinkexAdapterOptions = {},
): ScraperAdapter {
  const { client: injectedClient, ...extractOptions } = options;
  const client = injectedClient ?? createLinkexClient();

  return {
    hostname: "linkex.io",
    name: "linkex",
    mode: "direct",

    matches: (url: URL) =>
      SHARE_HOSTNAMES.has(url.hostname) &&
      parseLinkexShareToken(url) !== null,

    resolveDownloadUrl: (destination: string) => destination,

    extract: async (document) =>
      extractLinkexShare(new URL(document.url), client, extractOptions),
  };
}

export const linkexAdapter = createLinkexAdapter();
