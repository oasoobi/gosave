import {
  createLinkexClient,
  type LinkexClient,
} from "../engine/clients/linkex";
import type { MediaSource, ScrapedItem } from "../engine/types";
import {
  createLinkexAuthConfig,
  ensureLinkexAuthLoaded,
} from "./linkex-auth";
import { isUsableMediaSource } from "./media-source-rules";

/**
 * 遅延解決（mediaSource → 直リンクURL）の実行層。
 *
 * auth_key 付きの直リンクURLは期限切れ・IP縛りがあるので保持せず、
 * 再生・ダウンロード・共有の直前にここで毎回解決する。
 */

export interface ResolveMediaOptions {
  /** テスト用に差し替えられる Linkex クライアント */
  linkexClient?: LinkexClient;
}

export interface ResolvedMedia {
  url: string;
  headers?: Record<string, string>;
}

let defaultLinkexClient: LinkexClient | null = null;

function getDefaultLinkexClient(): LinkexClient {
  if (!defaultLinkexClient) {
    defaultLinkexClient = createLinkexClient(createLinkexAuthConfig());
  }
  return defaultLinkexClient;
}

/** 参照情報（mediaSource）から直リンクURLを1回解決する */
export async function resolveMediaSource(
  source: MediaSource,
  options: ResolveMediaOptions = {},
): Promise<string> {
  // 起動直後に設定画面を開かなくても動画を再生・DL できるよう、保存済みトークンを読み込んでおく
  await ensureLinkexAuthLoaded();

  if (!isUsableMediaSource(source)) {
    throw new Error("動画の参照情報が正しくありません。");
  }

  if (source.provider === "linkex") {
    const client = options.linkexClient ?? getDefaultLinkexClient();
    const { url } = await client.resolveDirectUrl({
      shareToken: source.shareToken,
      fileId: source.fileId,
    });
    return url;
  }

  throw new Error("この動画には対応していません。");
}

/**
 * アイテムの再生・ダウンロード用URLを返す。
 * - mediaSource があれば毎回その場で直リンクを解決する（mediaUrl に古い直リンクが入っていても使わない）
 * - mediaUrl だけのアイテムはそのまま使う
 * - どちらも無ければ null
 */
export async function resolveItemMedia(
  item: Pick<ScrapedItem, "mediaUrl" | "mediaSource" | "mediaHeaders">,
  options: ResolveMediaOptions = {},
): Promise<ResolvedMedia | null> {
  if (isUsableMediaSource(item.mediaSource)) {
    const url = await resolveMediaSource(item.mediaSource, options);
    return { url, headers: item.mediaHeaders };
  }

  const url = item.mediaUrl?.trim();
  if (url) {
    return { url, headers: item.mediaHeaders };
  }

  return null;
}
