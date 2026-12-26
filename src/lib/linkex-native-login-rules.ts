import {
  normalizeOpenLinkexLoginResult,
  type OpenLinkexLoginOptions,
  type OpenLinkexLoginResult,
} from "../../modules/linkex-login/normalize";
import {
  parseLinkexAuthMessage,
  type LinkexAuth,
} from "./linkex-auth-rules";

/**
 * iOS ネイティブ Linkex ログインシート（modules/linkex-login）まわりの純粋ロジック。
 *
 * expo / react-native に依存しないので、bun のテストスクリプトから直接 import できる。
 * 注意: ログイン情報（トークンを含む）は絶対にログ・エラーメッセージ・UI にそのまま出さない。
 */

export type LinkexNativeLoginRawResult = OpenLinkexLoginResult;

/** JS 側で検証・保存まで終えた結果 */
export type LinkexNativeLoginOutcome =
  | { status: "logged_in"; auth: LinkexAuth }
  | { status: "cancelled" };

/**
 * この環境で iOS ネイティブログインシートを使うか。
 * iOS かつネイティブモジュールがリンクされているときだけ true。
 * Web / Android / Expo Go / モジュール追加前にビルドしたバイナリでは false（RN の Modal にフォールバック）。
 */
export function shouldUseNativeLinkexLogin(params: {
  platform: string;
  moduleAvailable: boolean;
}): boolean {
  return params.platform === "ios" && params.moduleAvailable;
}

/** ネイティブに渡すオプションとして最低限の値が揃っているか */
export function isValidLinkexNativeLoginOptions(
  options: OpenLinkexLoginOptions | null | undefined,
): boolean {
  if (!options) return false;
  if (typeof options.url !== "string" || !options.url.startsWith("https://")) {
    return false;
  }
  if (
    typeof options.userCacheKey !== "string" ||
    options.userCacheKey.trim().length === 0
  ) {
    return false;
  }
  return true;
}

/** WebView 内で開いてよい URL か（ネイティブ側の遷移ポリシーと同じ：https と about:blank だけ） */
export function isAllowedLinkexLoginUrl(
  url: string | null | undefined,
): boolean {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (trimmed === "about:blank") return true;
  return trimmed.startsWith("https://");
}

/**
 * ネイティブモジュールから返った値を検証し、保存可能な認証情報（またはキャンセル）に変換する。
 *
 * - 想定外の型・不正な status・空の raw → null
 * - raw は既存の parseLinkexAuthMessage に `{ type: "linkex-auth", raw }` として通し、
 *   トークンが取り出せない壊れた値は保存しない（ネイティブ側の検証に加えた二重チェック）
 */
export function resolveLinkexNativeLoginOutcome(
  value: unknown,
  nowMs: number = Date.now(),
): LinkexNativeLoginOutcome | null {
  const normalized = normalizeOpenLinkexLoginResult(value);
  if (!normalized) return null;

  if (normalized.status === "cancelled") {
    return { status: "cancelled" };
  }

  const message = JSON.stringify({ type: "linkex-auth", raw: normalized.raw });
  const auth = parseLinkexAuthMessage(message);
  if (!auth) return null;

  return {
    status: "logged_in",
    auth: { ...auth, savedAtMs: nowMs },
  };
}
