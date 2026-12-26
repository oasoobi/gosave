import {
  getDefaultEcloudClient,
  type EcloudClient,
} from "@/engine/clients/ecloud";
import {
  extractEcloudShare,
  isEcloudHost,
  parseEcloudShareCode,
  type EcloudExtractOptions,
} from "@/engine/extractors/ecloud";
import type { ScraperAdapter } from "@/engine/types";

export interface EcloudAdapterOptions extends EcloudExtractOptions {
  /** テスト用に差し替えられる Ecloud クライアント */
  client?: EcloudClient;
}

/**
 * Ecloud（ecloud.website / www.ecloud.website）の共有リンク用アダプタ。
 *
 * mode: "direct" によりページ HTML は取りに行かず、URL の末尾から共有コードを取り出して
 * rnzxsw.ecloud.website の API を直接叩く。ゲストログイン（署名キー不要）で得た
 * トークンをクライアント内で使い回す。動画の直リンクは抽出時には固定せず、
 * 再生・ダウンロード直前に info_by_links で都度解決する。
 */
export function createEcloudAdapter(
  options: EcloudAdapterOptions = {},
): ScraperAdapter {
  const { client: injectedClient, ...extractOptions } = options;
  const client = injectedClient ?? getDefaultEcloudClient();

  return {
    hostname: "ecloud.website",
    name: "ecloud",
    mode: "direct",

    matches: (url: URL) =>
      isEcloudHost(url.hostname) && parseEcloudShareCode(url) !== null,

    resolveDownloadUrl: (destination: string) => destination,

    extract: async (document) =>
      extractEcloudShare(new URL(document.url), client, extractOptions),
  };
}

export const ecloudAdapter = createEcloudAdapter();
