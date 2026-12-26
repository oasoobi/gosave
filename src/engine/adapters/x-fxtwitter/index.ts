import {
  createFxTwitterClient,
  type FxTwitterClient,
} from "@/engine/clients/fxtwitter";
import {
  extractFxTwitterStatus,
  isSupportedXHostname,
} from "@/engine/extractors/fxtwitter";
import type { ScraperAdapter } from "@/engine/types";

export interface XFxtwitterAdapterOptions {
  /** テスト用に差し替えられる FxEmbed API クライアント */
  client?: FxTwitterClient;
}

/**
 * X（x.com / twitter.com / fxtwitter.com / fixupx.com / vxtwitter.com）の
 * ポストURL用アダプタ。
 *
 * mode: "direct" によりページHTMLは取りに行かず、FxEmbed API v2
 * （https://api.fxtwitter.com/2/status/<id>）を直接呼ぶ。
 * 元ポストの動画・GIF だけを抽出し、引用ポストと画像は対象外。
 * 対応ホストのポストURL以外（プロフィール等）は extract で日本語エラーにする。
 */
export function createXFxtwitterAdapter(
  options: XFxtwitterAdapterOptions = {},
): ScraperAdapter {
  const client = options.client ?? createFxTwitterClient();

  return {
    hostname: "x.com",
    name: "x-fxtwitter",
    mode: "direct",

    matches: (url: URL) => isSupportedXHostname(url.hostname),

    resolveDownloadUrl: (destination: string) => destination,

    extract: async (document) =>
      extractFxTwitterStatus(new URL(document.url), client),
  };
}

export const xFxtwitterAdapter = createXFxtwitterAdapter();
