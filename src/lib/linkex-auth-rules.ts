import { z } from "zod";

/**
 * Linkex のログイン情報まわりの純粋ロジック。
 *
 * Linkex（https://www.linkex.io）はログイン後のトークンをブラウザの localStorage
 * キー `linkex_user_cache_v1` の `users[currentUid].credentials.token` に持つ。
 * ここでは expo / react-native に依存せず、パース・JWT の exp 読み取り・期限判定・
 * Authorization ヘッダ生成などだけを行う（bun のテストスクリプトから直接 import できる）。
 *
 * 注意: トークン文字列は絶対にログ・エラーメッセージ・UI にそのまま出さない。
 */

/** Linkex がブラウザの localStorage に置くキャッシュのキー */
export const LINKEX_USER_CACHE_KEY = "linkex_user_cache_v1";

/** Linkex Web のオリジン（ログイン WebView のメッセージ検証にも使う） */
export const LINKEX_WEB_HOSTNAMES = ["www.linkex.io", "linkex.io"] as const;

/**
 * ログイン WebView の開始 URL（Linkex のログインモーダルを直接開くルート）。
 *
 * 2026-12-26 に実サイト（https://www.linkex.io/）で確認した挙動:
 * - トップページの「Web版」ボタンは遷移せず、同じページ上でログインモーダルを開くだけ
 *   （Google / Apple / メールで続行）。
 * - `/login` ルートは同じログインモーダルを直接開く（ログイン後は同じオリジンの
 *   `/drive/all?source=linkex_official` へ遷移）。
 * - トップページは navigator.userAgent だけでモバイル判定しており（画面幅は見ない）、
 *   iPhone UA だと「Web版」ボタンもログイン入口も描画されない。
 *
 * 同じオリジン（https://www.linkex.io）なので、WebView からのメッセージ検証
 * （isLinkexWebOrigin）はそのまま www.linkex.io として通る。
 */
export const LINKEX_WEB_LOGIN_URL = "https://www.linkex.io/login";

/**
 * Linkex Web がデスクトップ表示と判定する UA（Windows Chrome）。
 *
 * Linkex は UA だけでモバイル表示に切り替えるため、iPhone の WebView UA のままだと
 * ログインモーダルを閉じたあとに再び開く入口（「Web版」ボタン）が消えてしまう。
 * - macOS Safari の UA にすると navigator.platform=MacIntel + maxTouchPoints>1 という
 *   Linkex 側の iPad 判定に引っかかり、モバイル扱いのままになる
 * - CSS のレイアウトは viewport 幅で決まるので、スマホ幅でもスマホ向けに収まる
 */
export const LINKEX_DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/**
 * 期限切れ判定の余裕（ms）。トークンの exp ちょうどで通信中に切れる事故を避けるため、
 * exp の 60 秒前から期限切れとして扱う。
 */
export const LINKEX_EXPIRY_SKEW_MS = 60_000;

/** トークンリフレッシュ自体に失敗したときの利用者向けメッセージ（トークン値は含めない） */
export const LINKEX_REFRESH_FAILED_MESSAGE =
  "Linkexのログイン期限が切れました。設定画面から再ログインしてください。";

export interface LinkexAuth {
  /** 独自 JWT（credentials.token） */
  token: string;
  /** リフレッシュトークン（credentials.refreshToken） */
  refreshToken?: string;
  /** リフレッシュトークンを最後に更新した時刻（ms） */
  refreshTokenUpdatedAt?: number;
  /** linkex_user_cache_v1 の currentUid */
  uid?: string;
  /** 端末に保存した時刻（ms） */
  savedAtMs?: number;
}

export type LinkexAuthStatus = "missing" | "expired" | "active";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "Bearer xxx" の接頭辞を（大文字小文字を問わず）外して前後の空白を落とす */
function stripBearerPrefix(value: string): string {
  const trimmed = value.trim();
  if (/^bearer\s+/i.test(trimmed)) {
    return trimmed.replace(/^bearer\s+/i, "").trim();
  }
  return trimmed;
}

function parseCredentials(
  value: unknown,
): {
  token: string;
  refreshToken: string;
  refreshTokenUpdatedAt?: number;
} | null {
  let credentials: unknown = value;

  // 実データで credentials 自体が JSON 文字列になっている形にも備える
  if (typeof credentials === "string") {
    try {
      credentials = JSON.parse(credentials);
    } catch {
      return null;
    }
  }

  if (!isRecord(credentials)) return null;

  const token =
    typeof credentials.token === "string" ? credentials.token.trim() : "";
  if (!token) return null;

  const refreshToken =
    typeof credentials.refreshToken === "string"
      ? credentials.refreshToken.trim()
      : "";

  const updatedAtRaw = credentials.refreshTokenUpdatedAt;
  const refreshTokenUpdatedAt =
    typeof updatedAtRaw === "number" &&
    Number.isFinite(updatedAtRaw) &&
    updatedAtRaw >= 0
      ? updatedAtRaw
      : undefined;

  return { token, refreshToken, refreshTokenUpdatedAt };
}

/**
 * localStorage `linkex_user_cache_v1` の生JSONから、現在のユーザーのトークンを取り出す。
 *
 * - 不正 JSON・空文字・別構造・トークン欠損はすべて null（例外は投げない）
 * - `currentUid` のユーザーが `users` に居ない場合は、`users` の先頭要素などへ
 *   フォールバックせず null を返す（別ユーザーのトークンを取り違えないため）
 */
export function parseLinkexUserCache(
  raw: string | null | undefined,
): LinkexAuth | null {
  if (typeof raw !== "string") return null;

  const text = raw.trim();
  if (text.length === 0) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) return null;

  const uidRaw = parsed.currentUid;
  const uid =
    typeof uidRaw === "string"
      ? uidRaw.trim()
      : typeof uidRaw === "number" && Number.isFinite(uidRaw)
        ? String(uidRaw)
        : "";
  if (!uid) return null;

  const users = parsed.users;
  if (!isRecord(users)) return null;
  if (!Object.prototype.hasOwnProperty.call(users, uid)) return null;

  const user = users[uid];
  if (!isRecord(user)) return null;

  const credentials = parseCredentials(user.credentials);
  if (!credentials) return null;

  return {
    token: credentials.token,
    ...(credentials.refreshToken
      ? { refreshToken: credentials.refreshToken }
      : {}),
    ...(credentials.refreshTokenUpdatedAt !== undefined
      ? { refreshTokenUpdatedAt: credentials.refreshTokenUpdatedAt }
      : {}),
    uid,
  };
}

const BASE64_LOOKUP: Record<string, number> = (() => {
  const table: Record<string, number> = {};
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < alphabet.length; i += 1) {
    table[alphabet[i]] = i;
  }
  return table;
})();

/**
 * base64url（または base64）文字列をバイト列へデコードする純粋JS実装。
 * Buffer / atob に依存しない（Node / Bun / RN / Hermes のどこでも動く）。
 */
function decodeBase64ToBytes(input: string): number[] | null {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const clean = normalized.replace(/=+$/, "");
  if (clean.length === 0) return null;
  if (clean.length % 4 === 1) return null;

  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;

  for (let i = 0; i < clean.length; i += 1) {
    const value = BASE64_LOOKUP[clean[i]];
    if (value === undefined) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }

  return bytes;
}

/** UTF-8 のバイト列を文字列にする純粋JS実装（TextDecoder 非依存） */
function decodeUtf8(bytes: number[]): string | null {
  let out = "";
  let i = 0;

  while (i < bytes.length) {
    const b0 = bytes[i];

    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
      continue;
    }

    let extra: number;
    let codePoint: number;
    let min: number;

    if ((b0 & 0xe0) === 0xc0) {
      extra = 1;
      codePoint = b0 & 0x1f;
      min = 0x80;
    } else if ((b0 & 0xf0) === 0xe0) {
      extra = 2;
      codePoint = b0 & 0x0f;
      min = 0x800;
    } else if ((b0 & 0xf8) === 0xf0) {
      extra = 3;
      codePoint = b0 & 0x07;
      min = 0x10000;
    } else {
      return null;
    }

    if (i + extra >= bytes.length) return null;

    for (let k = 1; k <= extra; k += 1) {
      const b = bytes[i + k];
      if ((b & 0xc0) !== 0x80) return null;
      codePoint = (codePoint << 6) | (b & 0x3f);
    }

    if (
      codePoint < min ||
      codePoint > 0x10ffff ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ) {
      return null;
    }

    if (codePoint > 0xffff) {
      const shifted = codePoint - 0x10000;
      out += String.fromCharCode(
        0xd800 + (shifted >> 10),
        0xdc00 + (shifted & 0x3ff),
      );
    } else {
      out += String.fromCharCode(codePoint);
    }

    i += extra + 1;
  }

  return out;
}

/**
 * JWT の payload を base64url デコードして exp（秒）を ms で返す。
 * 署名検証はしない（表示・期限判定用のみ）。読めない・exp が無いトークンは null。
 * "Bearer xxx" 形式でも受け付ける。
 */
export function decodeJwtExpMs(
  token: string | null | undefined,
): number | null {
  if (typeof token !== "string") return null;

  const bare = stripBearerPrefix(token);
  if (!bare) return null;

  const parts = bare.split(".");
  if (parts.length < 2) return null;

  const payload = parts[1];
  if (!payload) return null;

  const bytes = decodeBase64ToBytes(payload);
  if (!bytes) return null;

  const json = decodeUtf8(bytes);
  if (!json) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) return null;

  const exp = parsed.exp;
  if (typeof exp !== "number" || !Number.isFinite(exp) || exp <= 0) return null;

  return exp * 1000;
}

/**
 * トークンが期限切れかどうか。
 * exp が読めるトークンのときだけ判定し（exp の LINKEX_EXPIRY_SKEW_MS 前から期限切れ扱い）、
 * exp が無い・読めないトークンは期限切れと判定しない。
 */
export function isLinkexTokenExpired(
  auth: { token?: string | null } | string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  const token = typeof auth === "string" ? auth : auth?.token;
  const expMs = decodeJwtExpMs(token ?? null);
  if (expMs === null) return false;
  return nowMs >= expMs - LINKEX_EXPIRY_SKEW_MS;
}

/** 保存済み認証の状態（未ログイン / 期限切れ / 有効） */
export function getLinkexAuthStatus(
  auth: { token?: string | null } | null | undefined,
  nowMs: number = Date.now(),
): LinkexAuthStatus {
  const token =
    auth && typeof auth.token === "string" ? auth.token.trim() : "";
  if (!token) return "missing";
  return isLinkexTokenExpired(token, nowMs) ? "expired" : "active";
}

/** Authorization ヘッダ値を組み立てる。すでに Bearer が付いていても二重に付けない。 */
export function toBearerHeader(token: string): string {
  const bare = stripBearerPrefix(typeof token === "string" ? token : "");
  return bare ? `Bearer ${bare}` : "";
}

/** WebView から来た URL が Linkex Web（https の www.linkex.io / linkex.io）かどうか */
export function isLinkexWebOrigin(url: string | null | undefined): boolean {
  if (typeof url !== "string" || url.trim().length === 0) return false;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  return (LINKEX_WEB_HOSTNAMES as readonly string[]).includes(parsed.hostname);
}

/**
 * WebView の injectedJavaScript が postMessage してきた文字列を検証して認証情報にする。
 * `{ type: "linkex-auth", raw: "<linkex_user_cache_v1 の生JSON>" }` だけを受け付ける。
 */
export function parseLinkexAuthMessage(
  message: string | null | undefined,
): LinkexAuth | null {
  if (typeof message !== "string" || message.trim().length === 0) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(message);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) return null;
  if (parsed.type !== "linkex-auth") return null;
  if (typeof parsed.raw !== "string") return null;

  return parseLinkexUserCache(parsed.raw);
}

/** 端末に保存する linkex-auth.json のスキーマ */
export const LinkexAuthSchema = z.object({
  token: z.string().trim().min(1),
  refreshToken: z.string().trim().min(1).optional(),
  refreshTokenUpdatedAt: z.number().int().nonnegative().optional(),
  uid: z.string().trim().min(1).optional(),
  savedAtMs: z.number().int().nonnegative().optional(),
});

/** 保存ファイルの生テキストを LinkexAuth に正規化する（空・壊れた JSON・別構造は null） */
export function parseLinkexAuthJson(
  text: string | null | undefined,
): LinkexAuth | null {
  if (typeof text !== "string" || text.trim().length === 0) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const result = LinkexAuthSchema.safeParse(parsed);
  if (!result.success) return null;

  return result.data;
}

/** 有効期限（ms）を「YYYY/M/D HH:mm」形式の端末ローカル時刻で表示する */
export function formatLinkexExpiry(expMs: number | null | undefined): string | null {
  if (typeof expMs !== "number" || !Number.isFinite(expMs)) return null;

  const date = new Date(expMs);
  if (Number.isNaN(date.getTime())) return null;

  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}
