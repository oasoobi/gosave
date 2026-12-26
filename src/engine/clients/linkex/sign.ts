/**
 * Linkex API のリクエスト署名（X-LinkInflu-Ts / X-LinkInflu-Sign）生成。
 *
 * 署名キーは公開リポジトリに書かず、環境変数 `EXPO_PUBLIC_LINKEX_SIGN_KEY`
 * （または呼び出し時の `signKey` 引数）から読み込む。
 * キーの値・トークンはログやエラーメッセージに絶対に出さない。
 */

import { LinkexSignKeyMissingError } from "./errors";
import { md5Hex } from "./md5";

/** 署名キーを渡す環境変数の名前（Expo がビルド時に埋め込む） */
export const LINKEX_SIGN_KEY_ENV = "EXPO_PUBLIC_LINKEX_SIGN_KEY";

const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

export interface LinkexSignInput {
  method?: string;
  /** クエリ文字列を含むパス（例: /api/drive/v1/file/get?file_id=...&share_token=...） */
  path: string;
  /** X-LinkInflu-App / X-LinkInflu-App-Lang など送信するヘッダー */
  headers?: Record<string, string | undefined>;
  /** POST / PUT / PATCH 時のシリアライズ済みボディ */
  body?: string;
  /** 省略時は現在時刻（Unix秒） */
  ts?: string | number;
  /** 署名キーの上書き（未指定なら EXPO_PUBLIC_LINKEX_SIGN_KEY） */
  signKey?: string;
}

/**
 * 署名キーを解決する。明示指定 → 環境変数 EXPO_PUBLIC_LINKEX_SIGN_KEY の順で見て、
 * どちらも空なら LinkexSignKeyMissingError（日本語メッセージ・値は含めない）を投げる。
 */
function readEnvSignKey(): string | undefined {
  try {
    // Expo がビルド時に値を埋め込む（dot 記法のまま書く必要がある）
    return process.env.EXPO_PUBLIC_LINKEX_SIGN_KEY;
  } catch {
    // process が無い環境では未設定として扱う
    return undefined;
  }
}

export function resolveLinkexSignKey(signKey?: string): string {
  const explicit = typeof signKey === "string" ? signKey.trim() : "";
  if (explicit) return explicit;

  const envKey = (readEnvSignKey() ?? "").trim();
  if (envKey) return envKey;

  throw new LinkexSignKeyMissingError();
}

/**
 * 署名ヘッダー（X-LinkInflu-Ts / X-LinkInflu-Sign）を生成する。
 *
 * 1. ヘッダーキーを小文字化し、x-linkinflu-ts に ts をセット、x-linkinflu-sign を除外
 * 2. x-linkinflu- で始まるヘッダーだけを key=value にしてコードポイント昇順ソート → & 結合 → MD5
 * 3. POST / PUT / PATCH は body（無ければ ""）の MD5、それ以外は ""
 * 4. md5(`path=${path}&header=${headerHash}&body=${bodyHash}&key=${signKey}`)
 */
export function buildLinkexSignedHeaders(
  input: LinkexSignInput,
): Record<string, string> {
  const signKey = resolveLinkexSignKey(input.signKey);
  const method = (input.method ?? "GET").toUpperCase();
  const ts = String(input.ts ?? Math.floor(Date.now() / 1000));

  const normalized: Record<string, string> = {};
  if (input.headers) {
    for (const [key, value] of Object.entries(input.headers)) {
      if (value != null) {
        normalized[key.toLowerCase()] = String(value);
      }
    }
  }
  normalized["x-linkinflu-ts"] = ts;
  delete normalized["x-linkinflu-sign"];

  const headerEntries = Object.entries(normalized)
    .filter(([key]) => key.startsWith("x-linkinflu-"))
    .map(([key, value]) => `${key}=${value}`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const headerHash = md5Hex(headerEntries.join("&"));
  const bodyHash = BODY_METHODS.has(method) ? md5Hex(input.body ?? "") : "";

  const sign = md5Hex(
    `path=${input.path}&header=${headerHash}&body=${bodyHash}&key=${signKey}`,
  );

  return {
    "X-LinkInflu-Ts": ts,
    "X-LinkInflu-Sign": sign,
  };
}
