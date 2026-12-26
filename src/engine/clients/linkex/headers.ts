/**
 * Linkex 非公式API（prod.linkex.io）用の接続設定とヘッダ生成。
 *
 * 将来 Authorization / 署名（X-LinkInflu-Ts / X-LinkInflu-Sign）が必須になっても
 * ここ1か所を差し替えれば全リクエストに反映されるように分離している。
 */

export const LINKEX_BASE_URL = "https://prod.linkex.io";
export const LINKEX_WEB_ORIGIN = "https://www.linkex.io";

/** 将来サーバー側の検証が厳格化されたときに渡す認証・署名の値（現在は未指定で通過する） */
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
