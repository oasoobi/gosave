/**
 * Linkex ネイティブログイン（modules/linkex-login）の JS/Native 間でやり取りする型と、
 * ネイティブから返った値を検証する純粋ロジック。
 *
 * react-native / expo に依存しないので、bun のテストスクリプトから直接 import できる。
 * 注意: `raw` は Linkex のログイン情報（トークンを含む）なので、絶対にログや UI に出さない。
 */

export interface OpenLinkexLoginOptions {
  /** 最初に開くログイン URL（https:// のみ） */
  url: string;
  /** WKWebView.customUserAgent（Linkex のデスクトップ判定用 UA を渡す） */
  userAgent?: string;
  /** ナビゲーションバーのタイトル */
  title?: string;
  /** ログイン画面の上のヒント表示（省略可） */
  hint?: string;
  /** localStorage の監視対象キー（linkex_user_cache_v1） */
  userCacheKey: string;
}

export type OpenLinkexLoginResult =
  | { status: "logged_in"; raw: string }
  | { status: "cancelled" };

export type LinkexLoginNativeModule = {
  isAvailable(): boolean;
  openLogin(options: OpenLinkexLoginOptions): Promise<unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * ネイティブから返った値を検証して `OpenLinkexLoginResult` に正規化する。
 * 想定外の型・未知の status・空の raw はすべて null（呼び出し側でエラー扱い）。
 */
export function normalizeOpenLinkexLoginResult(
  value: unknown,
): OpenLinkexLoginResult | null {
  if (!isRecord(value)) return null;

  if (value.status === "cancelled") {
    return { status: "cancelled" };
  }

  if (
    value.status === "logged_in" &&
    typeof value.raw === "string" &&
    value.raw.trim().length > 0
  ) {
    return { status: "logged_in", raw: value.raw };
  }

  return null;
}
