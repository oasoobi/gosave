import {
  getDefaultEcloudClient,
  type EcloudClient,
} from "../engine/clients/ecloud";
import {
  createLinkexClient,
  LinkexApiError,
  LinkexEmptyUrlError,
  type LinkexClient,
} from "../engine/clients/linkex";
import type { MediaSource, ScrapedItem } from "../engine/types";
import {
  canRefreshLinkexAuth,
  createLinkexAuthConfig,
  ensureLinkexAuthLoaded,
  forceRefreshLinkexAuth,
  getCachedLinkexAuthStatus,
  refreshLinkexAuthIfNeeded,
  type LinkexAuth,
} from "./linkex-auth";
import { isUsableMediaSource } from "./media-source-rules";

/**
 * 遅延解決（mediaSource → 直リンクURL）の実行層。
 *
 * auth_key 付きの直リンクURLは期限切れ・IP縛りがあるので保持せず、
 * 再生・ダウンロード・共有の直前にここで毎回解決する。
 *
 * Linkex の独自 JWT は refreshToken で自動更新する:
 * 1. /file/get を呼ぶ前に、保存トークンが期限切れ（exp 60秒前以降）なら先にリフレッシュ
 * 2. /file/get が空の url を返した／認証エラー（401/403）になったら、1回だけ強制リフレッシュして再試行
 *    （1回の解決でリフレッシュは最大1回・/file/get は最大2回。無限ループしない）
 */

export interface ResolveMediaOptions {
  /** テスト用に差し替えられる Linkex クライアント */
  linkexClient?: LinkexClient;
  /** テスト用に差し替えられる Ecloud クライアント */
  ecloudClient?: EcloudClient;
  /** テスト用に差し替えられる期限切れ時のリフレッシュ処理 */
  refreshLinkexAuth?: () => Promise<LinkexAuth | null>;
  /** テスト用に差し替えられる強制リフレッシュ処理 */
  forceRefreshLinkexAuth?: () => Promise<LinkexAuth | null>;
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

/** リフレッシュして再試行する価値のある /file/get の失敗か */
function isLinkexRetryableAuthFailure(error: unknown): boolean {
  if (error instanceof LinkexEmptyUrlError) return true;
  return (
    error instanceof LinkexApiError &&
    (error.code === 401 || error.code === 403)
  );
}

async function resolveLinkexDirectUrl(
  source: Extract<MediaSource, { provider: "linkex" }>,
  options: ResolveMediaOptions,
): Promise<string> {
  const client = options.linkexClient ?? getDefaultLinkexClient();
  const params = { shareToken: source.shareToken, fileId: source.fileId };

  // テストで差し替えたクライアントには自動リフレッシュを介入させない
  const autoRefresh = !options.linkexClient;

  let refreshedBeforeCall = false;

  if (
    autoRefresh &&
    getCachedLinkexAuthStatus() === "expired" &&
    canRefreshLinkexAuth()
  ) {
    const refreshIfNeeded =
      options.refreshLinkexAuth ?? (() => refreshLinkexAuthIfNeeded());
    await refreshIfNeeded();
    refreshedBeforeCall = true;
  }

  try {
    const { url } = await client.resolveDirectUrl(params);
    return url;
  } catch (error) {
    if (
      autoRefresh &&
      !refreshedBeforeCall &&
      canRefreshLinkexAuth() &&
      isLinkexRetryableAuthFailure(error)
    ) {
      const forceRefresh =
        options.forceRefreshLinkexAuth ?? (() => forceRefreshLinkexAuth());
      const updated = await forceRefresh();
      if (updated) {
        // リトライは1回だけ。ここで失敗したらそのまま例外を返す（再帰・ループしない）
        const { url } = await client.resolveDirectUrl(params);
        return url;
      }
    }

    throw error;
  }
}

/** 参照情報（mediaSource）から直リンクURLを1回解決する */
export async function resolveMediaSource(
  source: MediaSource,
  options: ResolveMediaOptions = {},
): Promise<string> {
  if (!isUsableMediaSource(source)) {
    throw new Error("動画の参照情報が正しくありません。");
  }

  if (source.provider === "linkex") {
    // 起動直後に設定画面を開かなくても動画を再生・DL できるよう、保存済みトークンを読み込んでおく
    await ensureLinkexAuthLoaded();
    return resolveLinkexDirectUrl(source, options);
  }

  if (source.provider === "ecloud") {
    // Ecloud はゲストトークンをクライアント内で使い回し、info_by_links で都度直リンクを取る
    const client = options.ecloudClient ?? getDefaultEcloudClient();
    return client.resolvePlaybackUrl(source.linkId);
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
