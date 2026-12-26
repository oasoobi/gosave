import {
  getDefaultEcloudClient,
  type EcloudClient,
} from "@/engine/clients/ecloud";
import {
  extractEcloudShare,
  isEcloudHost,
  isHostOrSubdomain,
  parseEcloudShareCode,
  type EcloudExtractOptions,
} from "@/engine/extractors/ecloud";
import type { ScraperAdapter } from "@/engine/types";

export interface EcloudAdapterOptions extends EcloudExtractOptions {
  /** テスト用に差し替えられる Ecloud クライアント */
  client?: EcloudClient;
  /** アダプタの識別名（既定 "ecloud"） */
  name?: string;
}

/**
 * Ecloud（ecloud.website / ecloud-douga.com とそのサブドメイン）の共有リンク用アダプタ。
 *
 * mode: "direct" によりページ HTML は取りに行かず、URL の末尾から共有コードを取り出して
 * rnzxsw.ecloud.website の API を直接叩く。ゲストログイン（署名キー不要）で得た
 * トークンをクライアント内で使い回す。動画の直リンクは抽出時には固定せず、
 * 再生・ダウンロード直前に info_by_links で都度解決する。
 *
 * hostname を指定すると、その未対応ホスト（と www / サブドメイン）を Ecloud として扱う。
 * フォールバックで利用者が Ecloud を選んだときに使う。
 */
export function createEcloudAdapter(
  options: EcloudAdapterOptions = {},
): ScraperAdapter {
  const {
    client: injectedClient,
    hostname: rawCustomHostname,
    name = "ecloud",
    ...extractOptions
  } = options;
  const client = injectedClient ?? getDefaultEcloudClient();
  const customHostname = rawCustomHostname
    ?.trim()
    .replace(/^www\./i, "")
    .toLowerCase() || undefined;

  const matches = (url: URL): boolean =>
    customHostname
      ? isHostOrSubdomain(url.hostname, customHostname) &&
        parseEcloudShareCode(url, { hostname: customHostname }) !== null
      : isEcloudHost(url.hostname) && parseEcloudShareCode(url) !== null;

  return {
    hostname: customHostname ?? "ecloud.website",
    name,
    mode: "direct",

    matches,

    resolveDownloadUrl: (destination: string) => destination,

    extract: async (document) =>
      extractEcloudShare(new URL(document.url), client, {
        ...extractOptions,
        ...(customHostname ? { hostname: customHostname } : {}),
      }),
  };
}

export const ecloudAdapter = createEcloudAdapter();
