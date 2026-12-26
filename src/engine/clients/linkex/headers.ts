/**
 * Linkex 非公式API（prod.linkex.io）用の接続設定とヘッダ生成。
 *
 * - 共通ヘッダ（X-LinkInflu-App / X-LinkInflu-App-Lang / Origin / Referer）
 * - Authorization（保存済みトークン）
 * - 署名（X-LinkInflu-Ts / X-LinkInflu-Sign）。署名必須の API（/file/get と
 *   /api/auth/v1/token/refresh）にだけ `signed: true` で付ける。
 */

import { buildLinkexSignedHeaders } from "./sign";

export const LINKEX_BASE_URL = "https://prod.linkex.io";
export const LINKEX_WEB_ORIGIN = "https://www.linkex.io";

/** リクエストに渡す認証・署名の値（現在は Authorization が主。ts/sign は手動上書き用） */
export interface LinkexRequestAuth {
  /** 例: "Bearer <token>" */
  authorization?: string;
  /** 例: "1798249178" */
  ts?: string;
  /** 例: "e5aee575369b2d848eadf37180296ba9" */
  sign?: string;
}

/**
 * Linkex API の共通リクエストヘッダを組み立てる。
 * - X-LinkInflu-App は必須（未指定時は code: 400002）
 * - X-LinkInflu-App-Lang / Origin / Referer は推奨
 * - Authorization / X-LinkInflu-Ts / X-LinkInflu-Sign は渡されたときだけ付ける
 */
export function buildLinkexHeaders(
  extra?: Record<string, string>,
  auth?: LinkexRequestAuth,
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-LinkInflu-App": "linkex",
    "X-LinkInflu-App-Lang": "ja",
    Origin: LINKEX_WEB_ORIGIN,
    Referer: `${LINKEX_WEB_ORIGIN}/`,
  };

  if (auth?.authorization) headers.Authorization = auth.authorization;
  if (auth?.ts) headers["X-LinkInflu-Ts"] = auth.ts;
  if (auth?.sign) headers["X-LinkInflu-Sign"] = auth.sign;

  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      headers[key] = value;
    }
  }

  return headers;
}

export interface LinkexRequestHeadersOptions {
  method?: string;
  /** クエリ文字列を含むパス（例: url.pathname + url.search） */
  path: string;
  /** POST / PUT / PATCH のシリアライズ済みボディ */
  body?: string;
  /** 追加ヘッダー（Accept / Content-Type など） */
  extra?: Record<string, string>;
  /** true のとき署名ヘッダー（X-LinkInflu-Ts / X-LinkInflu-Sign）を付ける */
  signed?: boolean;
  /** 署名キーの上書き（未指定なら EXPO_PUBLIC_LINKEX_SIGN_KEY） */
  signKey?: string;
}

/**
 * Linkex API のリクエストヘッダを組み立てる。
 *
 * - `signed: true` なら、送信する全ヘッダー（X-LinkInflu-App / Lang / Ts）を対象に署名する
 * - auth に ts と sign が両方明示されていれば、手動指定を優先する（テスト互換）
 * - 署名キー未設定なら LinkexSignKeyMissingError を投げる（呼び出し元は fetch しない）
 */
export function buildLinkexRequestHeaders(
  options: LinkexRequestHeadersOptions,
  auth?: LinkexRequestAuth,
): Record<string, string> {
  const headers = buildLinkexHeaders(options.extra, auth);

  if (!options.signed) return headers;
  if (auth?.ts && auth?.sign) return headers;

  const signed = buildLinkexSignedHeaders({
    method: options.method ?? "GET",
    path: options.path,
    headers,
    body: options.body,
    ts: auth?.ts,
    signKey: options.signKey,
  });

  headers["X-LinkInflu-Ts"] = signed["X-LinkInflu-Ts"];
  headers["X-LinkInflu-Sign"] = signed["X-LinkInflu-Sign"];
  return headers;
}
