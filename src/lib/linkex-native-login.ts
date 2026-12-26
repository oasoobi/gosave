import { Platform } from "react-native";

import {
  isLinkexNativeLoginAvailable,
  openLinkexNativeLogin,
  type OpenLinkexLoginOptions,
} from "../../modules/linkex-login";
import {
  LINKEX_DESKTOP_USER_AGENT,
  LINKEX_USER_CACHE_KEY,
  LINKEX_WEB_LOGIN_URL,
} from "./linkex-auth-rules";
import { saveLinkexAuth } from "./linkex-auth";
import {
  isValidLinkexNativeLoginOptions,
  resolveLinkexNativeLoginOutcome,
  shouldUseNativeLinkexLogin,
  type LinkexNativeLoginOutcome,
} from "./linkex-native-login-rules";

export const LINKEX_NATIVE_LOGIN_TITLE = "Linkex にログイン";

/** RN の LinkexLoginModal のヒントと同じ文言 */
export const LINKEX_NATIVE_LOGIN_HINT =
  "Linkex にログインすると自動でこの画面が閉じます。入力した情報はこの画面内だけに保持され、アプリはログイン用のトークンだけを保存します。";

/**
 * この端末・ビルドで iOS ネイティブの Linkex ログインシートが使えるか。
 * false（Web / Android / Expo Go / モジュール追加前のバイナリ）なら既存の RN Modal にフォールバックする。
 */
export function isLinkexNativeLoginUsable(): boolean {
  return shouldUseNativeLinkexLogin({
    platform: Platform.OS,
    moduleAvailable: isLinkexNativeLoginAvailable(),
  });
}

/**
 * iOS ネイティブのシート（WKWebView + window.open の子ポップアップ対応）で Linkex にログインする。
 *
 * - ネイティブから返った raw は JS 側でも parseLinkexAuthMessage で検証し直してから
 *   saveLinkexAuth で端末に保存する（二重チェック）。
 * - ログインできたときは `{ status: "logged_in", auth }`、閉じられたときは `{ status: "cancelled" }`。
 * - 使えない環境・想定外の結果・保存失敗は例外を投げるので、呼び出し側で表示やフォールバックを行う。
 */
export async function openLinkexNativeLoginSheet(): Promise<LinkexNativeLoginOutcome> {
  if (!isLinkexNativeLoginUsable()) {
    throw new Error("LinkexLogin native module is not available");
  }

  const options: OpenLinkexLoginOptions = {
    url: LINKEX_WEB_LOGIN_URL,
    userAgent: LINKEX_DESKTOP_USER_AGENT,
    title: LINKEX_NATIVE_LOGIN_TITLE,
    hint: LINKEX_NATIVE_LOGIN_HINT,
    userCacheKey: LINKEX_USER_CACHE_KEY,
  };
  if (!isValidLinkexNativeLoginOptions(options)) {
    throw new Error("LinkexLogin options are invalid");
  }

  const rawResult = await openLinkexNativeLogin(options);
  const outcome = resolveLinkexNativeLoginOutcome(rawResult);
  if (!outcome) {
    throw new Error("Linkex のログイン情報を受け取れませんでした。");
  }
  if (outcome.status === "cancelled") {
    return outcome;
  }

  await saveLinkexAuth(outcome.auth);
  return outcome;
}
