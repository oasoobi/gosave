import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo-modules-core";

import {
  normalizeOpenLinkexLoginResult,
  type LinkexLoginNativeModule,
  type OpenLinkexLoginOptions,
  type OpenLinkexLoginResult,
} from "./normalize";

export type {
  OpenLinkexLoginOptions,
  OpenLinkexLoginResult,
  LinkexLoginNativeModule,
} from "./normalize";

/**
 * iOS 用のローカル Expo Module（modules/linkex-login）。
 * ネイティブにリンクされていない環境（Web・Android・モジュール追加前にビルドしたバイナリ・Expo Go など）では null になる。
 */
const LinkexLogin: LinkexLoginNativeModule | null =
  Platform.OS === "ios"
    ? requireOptionalNativeModule<LinkexLoginNativeModule>("LinkexLogin")
    : null;

/** iOS ネイティブの Linkex ログインシートが使えるか。 */
export function isLinkexNativeLoginAvailable(): boolean {
  return LinkexLogin !== null && typeof LinkexLogin.openLogin === "function";
}

/**
 * iOS ネイティブのログインシート（WKWebView + window.open 子ビュー対応）を開く。
 * モジュールが使えない場合は例外を投げるので、呼び出し側でフォールバックすること。
 */
export async function openLinkexNativeLogin(
  options: OpenLinkexLoginOptions,
): Promise<OpenLinkexLoginResult> {
  if (!LinkexLogin || typeof LinkexLogin.openLogin !== "function") {
    throw new Error("LinkexLogin native module is not available");
  }

  const result = await LinkexLogin.openLogin(options);
  const normalized = normalizeOpenLinkexLoginResult(result);
  if (!normalized) {
    throw new Error("LinkexLogin native module returned an unexpected result");
  }
  return normalized;
}

export default LinkexLogin;
