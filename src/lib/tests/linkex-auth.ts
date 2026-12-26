/**
 * Verification script for Linkex WebView login auth (pure rules / memory store /
 * Linkex client auth wiring / resolver & adapter wiring / empty-url error branching).
 *
 * Run: bun src/lib/tests/linkex-auth.ts
 */

import {
  LINKEX_DESKTOP_USER_AGENT,
  LINKEX_EXPIRY_SKEW_MS,
  LINKEX_USER_CACHE_KEY,
  LINKEX_WEB_LOGIN_URL,
  decodeJwtExpMs,
  formatLinkexExpiry,
  getLinkexAuthStatus,
  isLinkexTokenExpired,
  isLinkexWebOrigin,
  parseLinkexAuthJson,
  parseLinkexAuthMessage,
  parseLinkexUserCache,
  toBearerHeader,
} from "../linkex-auth-rules";
import {
  clearLinkexAuth,
  createLinkexAuthConfig,
  ensureLinkexAuthLoaded,
  getCachedLinkexAuth,
  getCachedLinkexAuthStatus,
  getLinkexAuthorizationHeader,
  saveLinkexAuth,
  saveLinkexAuthFromUserCache,
} from "../linkex-auth";
import {
  createLinkexClient,
  LinkexApiError,
} from "../../engine/clients/linkex";
import { createLinkexAdapter } from "../../engine/adapters/linkex";
import { AdapterRegistry } from "../../engine/registry";
import { ScraperEngine } from "../../engine/engine";
import type { MediaSource } from "../../engine/types";
import { resolveMediaSource } from "../media-resolver";

// Linkex の署名必須 API（/file/get）をテストするためのダミーキー（実キーは使わない）
process.env.EXPO_PUBLIC_LINKEX_SIGN_KEY = "test-dummy-sign-key";

let passed = 0;
const failures: string[] = [];

function eq<T>(name: string, actual: T, expected: T): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
    return;
  }
  failures.push(`${name}: expected ${e}, got ${a}`);
  console.error(`FAIL ${name}: expected ${e}, got ${a}`);
}

function ok(name: string, condition: boolean): void {
  if (condition) {
    passed++;
    return;
  }
  failures.push(`${name}: expected truthy, got false`);
  console.error(`FAIL ${name}: expected truthy, got false`);
}

function utf8Bytes(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const cp = text.codePointAt(i)!;
    if (cp > 0xffff) i += 1;
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(
        0xe0 | (cp >> 12),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return bytes;
}

function base64UrlEncode(text: string): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bytes = utf8Bytes(text);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += alphabet[((b1 & 0x0f) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) out += alphabet[b2 & 0x3f];
  }
  return out;
}

function makeJwt(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: "HS256", typ: "JWT" },
): string {
  const encode = (value: unknown) => base64UrlEncode(JSON.stringify(value));
  return `${encode(header)}.${encode(payload)}.test-signature`;
}

const NOW = 1_800_000_000_000; // ms
const NOW_SEC = Math.floor(NOW / 1000);

function cacheJson(
  options: {
    currentUid?: unknown;
    users?: unknown;
    credentials?: unknown;
  } = {},
): string {
  const uid = "currentUid" in options ? options.currentUid : "996849283";
  const users =
    "users" in options
      ? options.users
      : {
          "996849283": {
            credentials:
              "credentials" in options
                ? options.credentials
                : { token: "jwt-token-1", refreshToken: "refresh-1" },
            system: { storageSpace: { totalSpace: 1 } },
          },
        };

  return JSON.stringify({ currentUid: uid, users });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function paged(list: unknown[]): Record<string, unknown> {
  return {
    code: 0,
    message: "OK",
    data: {
      list,
      pagination: {
        page: 1,
        page_size: 20,
        total_count: list.length,
        total_pages: 1,
        has_next: false,
      },
    },
  };
}

function video(id: string) {
  return { id, type: "video", name: `${id}.mov`, size: 1 };
}

async function expectLinkexError(
  name: string,
  run: () => Promise<unknown>,
  check: (error: LinkexApiError) => boolean,
): Promise<void> {
  try {
    await run();
    failures.push(`${name}: expected LinkexApiError but resolved`);
    console.error(`FAIL ${name}: expected error`);
  } catch (error) {
    if (!(error instanceof LinkexApiError)) {
      failures.push(`${name}: not a LinkexApiError (${String(error)})`);
      console.error(`FAIL ${name}: wrong error`, error);
      return;
    }
    ok(name, check(error));
  }
}

// ---- rules: parseLinkexUserCache ----
{
  const parsed = parseLinkexUserCache(cacheJson());
  eq("cache: valid token", parsed, {
    token: "jwt-token-1",
    refreshToken: "refresh-1",
    uid: "996849283",
  });

  eq(
    "cache: numeric currentUid",
    parseLinkexUserCache(cacheJson({ currentUid: 42, users: { "42": { credentials: { token: "t" } } } })),
    { token: "t", uid: "42" },
  );

  eq(
    "cache: credentials as JSON string",
    parseLinkexUserCache(
      cacheJson({ credentials: JSON.stringify({ token: "t2", refreshToken: "r2" }) }),
    ),
    { token: "t2", refreshToken: "r2", uid: "996849283" },
  );

  eq("cache: whitespace token trimmed", parseLinkexUserCache(cacheJson({ credentials: { token: "  t3  " } })), {
    token: "t3",
    uid: "996849283",
  });

  eq("cache: invalid JSON -> null", parseLinkexUserCache("{not json"), null);
  eq("cache: empty string -> null", parseLinkexUserCache(""), null);
  eq("cache: whitespace -> null", parseLinkexUserCache("   "), null);
  eq("cache: null -> null", parseLinkexUserCache(null), null);
  eq("cache: undefined -> null", parseLinkexUserCache(undefined), null);
  eq("cache: JSON array -> null", parseLinkexUserCache("[]"), null);
  eq("cache: JSON string -> null", parseLinkexUserCache('"text"'), null);
  eq("cache: JSON number -> null", parseLinkexUserCache("42"), null);
  eq("cache: missing users -> null", parseLinkexUserCache(JSON.stringify({ currentUid: "1" })), null);
  eq("cache: missing currentUid -> null", parseLinkexUserCache(JSON.stringify({ users: {} })), null);
  eq("cache: empty currentUid -> null", parseLinkexUserCache(cacheJson({ currentUid: "  " })), null);
  eq(
    "cache: currentUid missing in users does NOT fall back to first user",
    parseLinkexUserCache(
      cacheJson({
        currentUid: "other",
        users: { "996849283": { credentials: { token: "someone-else" } } },
      }),
    ),
    null,
  );
  eq(
    "cache: users entry not object -> null",
    parseLinkexUserCache(cacheJson({ users: { "996849283": "oops" } })),
    null,
  );
  eq(
    "cache: credentials missing -> null",
    parseLinkexUserCache(cacheJson({ users: { "996849283": {} } })),
    null,
  );
  eq(
    "cache: credentials not object -> null",
    parseLinkexUserCache(cacheJson({ credentials: 123 })),
    null,
  );
  eq(
    "cache: credentials string not JSON -> null",
    parseLinkexUserCache(cacheJson({ credentials: "not-json" })),
    null,
  );
  eq(
    "cache: empty token -> null",
    parseLinkexUserCache(cacheJson({ credentials: { token: "   " } })),
    null,
  );
  eq(
    "cache: token not string -> null",
    parseLinkexUserCache(cacheJson({ credentials: { token: 123 } })),
    null,
  );
  eq(
    "cache: prototype key is not treated as a user",
    parseLinkexUserCache(
      JSON.stringify({ currentUid: "toString", users: { "1": { credentials: { token: "t" } } } }),
    ),
    null,
  );
}

// ---- rules: decodeJwtExpMs ----
{
  const expSec = NOW_SEC + 3600;
  const jwt = makeJwt({ exp: expSec, iss: "linkex" });
  eq("jwt: exp in ms", decodeJwtExpMs(jwt), expSec * 1000);
  eq("jwt: Bearer prefix accepted", decodeJwtExpMs(`Bearer ${jwt}`), expSec * 1000);
  eq("jwt: lowercase bearer accepted", decodeJwtExpMs(`bearer ${jwt}`), expSec * 1000);

  const unicodeJwt = makeJwt({ exp: 1799999999, name: "テスト動画" });
  eq("jwt: UTF-8 payload decodes", decodeJwtExpMs(unicodeJwt), 1799999999 * 1000);

  eq("jwt: no dot -> null", decodeJwtExpMs("opaque-token"), null);
  eq("jwt: empty payload -> null", decodeJwtExpMs("header..sig"), null);
  eq("jwt: invalid base64 -> null", decodeJwtExpMs("aG.VG9@@!!.sig"), null);
  eq("jwt: payload not JSON -> null", decodeJwtExpMs(`h.${base64UrlEncode("not json")}.s`), null);
  eq("jwt: missing exp -> null", decodeJwtExpMs(makeJwt({ iss: "linkex" })), null);
  eq("jwt: exp string -> null", decodeJwtExpMs(makeJwt({ exp: "1800000000" })), null);
  eq("jwt: exp zero -> null", decodeJwtExpMs(makeJwt({ exp: 0 })), null);
  eq("jwt: null -> null", decodeJwtExpMs(null), null);
  eq("jwt: empty string -> null", decodeJwtExpMs(""), null);
}

// ---- rules: isLinkexTokenExpired / getLinkexAuthStatus ----
{
  const future = makeJwt({ exp: Math.floor(NOW / 1000) + 3600 });
  const past = makeJwt({ exp: Math.floor(NOW / 1000) - 3600 });
  const nearExpiry = makeJwt({ exp: Math.floor((NOW + LINKEX_EXPIRY_SKEW_MS - 1) / 1000) });
  const justOutsideSkew = makeJwt({ exp: Math.floor((NOW + LINKEX_EXPIRY_SKEW_MS + 5000) / 1000) });

  eq("expiry: future -> false", isLinkexTokenExpired({ token: future }, NOW), false);
  eq("expiry: past -> true", isLinkexTokenExpired({ token: past }, NOW), true);
  eq("expiry: within skew -> true", isLinkexTokenExpired({ token: nearExpiry }, NOW), true);
  eq("expiry: outside skew -> false", isLinkexTokenExpired({ token: justOutsideSkew }, NOW), false);
  eq("expiry: string token accepted", isLinkexTokenExpired(future, NOW), false);
  eq("expiry: no exp -> false", isLinkexTokenExpired({ token: "opaque" }, NOW), false);
  eq("expiry: null -> false", isLinkexTokenExpired(null, NOW), false);

  eq("status: null -> missing", getLinkexAuthStatus(null, NOW), "missing");
  eq("status: empty token -> missing", getLinkexAuthStatus({ token: "   " }, NOW), "missing");
  eq("status: future -> active", getLinkexAuthStatus({ token: future }, NOW), "active");
  eq("status: past -> expired", getLinkexAuthStatus({ token: past }, NOW), "expired");
  eq("status: no exp -> active", getLinkexAuthStatus({ token: "opaque" }, NOW), "active");
}

// ---- rules: toBearerHeader ----
eq("bearer: plain token", toBearerHeader("abc.def.ghi"), "Bearer abc.def.ghi");
eq("bearer: already prefixed", toBearerHeader("Bearer abc"), "Bearer abc");
eq("bearer: lowercase prefix normalized", toBearerHeader("bearer abc"), "Bearer abc");
eq("bearer: extra spacing", toBearerHeader("  Bearer   abc  "), "Bearer abc");
eq("bearer: empty -> empty", toBearerHeader(""), "");
eq("bearer: whitespace -> empty", toBearerHeader("   "), "");

// ---- rules: origin / message / stored JSON / expiry format ----
{
  ok("origin: www.linkex.io", isLinkexWebOrigin("https://www.linkex.io/"));
  ok("origin: linkex.io with path", isLinkexWebOrigin("https://linkex.io/f/abc"));
  eq("origin: http rejected", isLinkexWebOrigin("http://www.linkex.io/"), false);
  eq("origin: lookalike suffix rejected", isLinkexWebOrigin("https://www.linkex.io.evil.example/"), false);
  eq("origin: subdomain rejected", isLinkexWebOrigin("https://evil.linkex.io/"), false);
  eq("origin: prod api rejected", isLinkexWebOrigin("https://prod.linkex.io/api"), false);
  eq("origin: garbage rejected", isLinkexWebOrigin("not a url"), false);
  eq("origin: empty rejected", isLinkexWebOrigin(""), false);

  // ログイン WebView の開始 URL: /login は www.linkex.io のまま（別オリジンではない）
  ok("login url: allowed origin", isLinkexWebOrigin(LINKEX_WEB_LOGIN_URL));
  eq("login url: host", new URL(LINKEX_WEB_LOGIN_URL).hostname, "www.linkex.io");
  eq("login url: path", new URL(LINKEX_WEB_LOGIN_URL).pathname, "/login");
  // デスクトップ UA は Linkex のモバイル判定（UA の正規表現）に一致しない
  eq(
    "desktop UA: not matched by Linkex mobile UA check",
    /Android|iPhone|iPod|iPad|Windows Phone|BlackBerry|BB10|webOS|IEMobile|Opera Mini|Mobile|Tablet/i.test(
      LINKEX_DESKTOP_USER_AGENT,
    ),
    false,
  );

  const message = JSON.stringify({ type: "linkex-auth", raw: cacheJson() });
  eq("message: valid", parseLinkexAuthMessage(message), {
    token: "jwt-token-1",
    refreshToken: "refresh-1",
    uid: "996849283",
  });
  eq("message: wrong type -> null", parseLinkexAuthMessage(JSON.stringify({ type: "other", raw: cacheJson() })), null);
  eq("message: raw not string -> null", parseLinkexAuthMessage(JSON.stringify({ type: "linkex-auth", raw: 1 })), null);
  eq("message: invalid JSON -> null", parseLinkexAuthMessage("oops"), null);
  eq("message: null -> null", parseLinkexAuthMessage(null), null);
  eq("message: raw fails cache parse -> null", parseLinkexAuthMessage(JSON.stringify({ type: "linkex-auth", raw: "{}" })), null);
  eq("cache key constant", LINKEX_USER_CACHE_KEY, "linkex_user_cache_v1");

  const stored = JSON.stringify({ token: "t", refreshToken: "r", uid: "u", savedAtMs: 1234 });
  eq("stored json: valid", parseLinkexAuthJson(stored), { token: "t", refreshToken: "r", uid: "u", savedAtMs: 1234 });
  eq("stored json: missing token -> null", parseLinkexAuthJson(JSON.stringify({ uid: "u" })), null);
  eq("stored json: empty token -> null", parseLinkexAuthJson(JSON.stringify({ token: "   " })), null);
  eq("stored json: broken -> null", parseLinkexAuthJson("{oops"), null);
  eq("stored json: empty -> null", parseLinkexAuthJson(""), null);
  eq("stored json: null -> null", parseLinkexAuthJson(null), null);
  eq("stored json: negative savedAtMs -> null", parseLinkexAuthJson(JSON.stringify({ token: "t", savedAtMs: -1 })), null);

  const expiry = formatLinkexExpiry(NOW);
  ok("expiry format: pattern", typeof expiry === "string" && /^\d{4}\/\d{1,2}\/\d{1,2} \d{2}:\d{2}$/.test(expiry));
  eq("expiry format: null", formatLinkexExpiry(null), null);
  eq("expiry format: NaN", formatLinkexExpiry(Number.NaN), null);
}

// ---- store: memory cache (bun ではディスクI/Oなしでメモリだけ動く) ----
{
  await clearLinkexAuth();
  eq("store: initial cache null", getCachedLinkexAuth(), null);
  eq("store: initial header undefined", getLinkexAuthorizationHeader(), undefined);
  eq("store: initial status missing", getCachedLinkexAuthStatus(), "missing");

  const futureJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600, iss: "linkex" });
  await saveLinkexAuth({
    token: futureJwt,
    refreshToken: "refresh-x",
    uid: "996849283",
    savedAtMs: NOW,
  });

  eq("store: cached token saved", getCachedLinkexAuth()?.token, futureJwt);
  eq("store: header built", getLinkexAuthorizationHeader(), `Bearer ${futureJwt}`);
  eq("store: status active", getCachedLinkexAuthStatus(), "active");

  // 保存後に読み込みが走っても、メモリ上の新しい値を古い読み込み結果で上書きしない
  await ensureLinkexAuthLoaded();
  eq("store: ensure after save keeps cached token", getCachedLinkexAuth()?.token, futureJwt);

  const saved = await saveLinkexAuthFromUserCache(cacheJson(), 4242);
  eq("store: save from user cache returns auth", saved, {
    token: "jwt-token-1",
    refreshToken: "refresh-1",
    uid: "996849283",
    savedAtMs: 4242,
  });
  eq("store: cache updated from user cache", getCachedLinkexAuth()?.token, "jwt-token-1");
  eq("store: invalid user cache is not saved", await saveLinkexAuthFromUserCache("not json"), null);
  eq("store: cache unchanged after invalid cache", getCachedLinkexAuth()?.token, "jwt-token-1");

  // 期限切れトークンを保存したときの状態
  const pastJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) - 3600 });
  await saveLinkexAuth({ token: pastJwt, savedAtMs: NOW });
  eq("store: expired token status", getCachedLinkexAuthStatus(), "expired");

  // 不正な認証は保存を拒否
  let rejected = false;
  try {
    await saveLinkexAuth({ token: "   " });
  } catch {
    rejected = true;
  }
  ok("store: invalid auth rejected", rejected);
  eq("store: rejected auth does not overwrite cache", getCachedLinkexAuth()?.token, pastJwt);

  await clearLinkexAuth();
  eq("store: cleared cache null", getCachedLinkexAuth(), null);
  eq("store: cleared header undefined", getLinkexAuthorizationHeader(), undefined);
  eq("store: cleared status missing", getCachedLinkexAuthStatus(), "missing");
}

// ---- client: Authorization header wiring + error branching ----
type RecordedRequest = { url: URL; headers: Record<string, string> };

function makeRecordingClient(extra: {
  auth?: ReturnType<typeof createLinkexAuthConfig>["auth"];
  authStatus?: ReturnType<typeof createLinkexAuthConfig>["authStatus"];
} = {}) {
  const requests: RecordedRequest[] = [];
  const client = createLinkexClient({
    ...extra,
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      requests.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });

      if (url.pathname.endsWith("/share/get/content")) {
        return jsonResponse(paged([video("v1")]));
      }
      if (url.pathname.endsWith("/file/get")) {
        const fileId = url.searchParams.get("file_id");
        if (fileId === "empty") {
          return jsonResponse({
            code: 0,
            message: "OK",
            data: { file: { id: fileId, type: "video", name: "e.mov", url: "" } },
          });
        }
        return jsonResponse({
          code: 0,
          message: "OK",
          data: {
            file: {
              id: fileId,
              type: "video",
              name: "v.mov",
              url: `https://file.getvideo.tools/pool/pub/x/1?uid=1&ip=1.2.3.4&auth_key=${fileId}`,
            },
          },
        });
      }
      return jsonResponse({ code: 404, message: "not found" });
    },
  });

  return { client, requests };
}

{
  const futureJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600, iss: "linkex" });
  await saveLinkexAuth({ token: futureJwt, savedAtMs: NOW });

  const { client, requests } = makeRecordingClient(createLinkexAuthConfig());
  await client.getContent({ shareToken: "tok" });
  const resolved = await client.resolveDirectUrl({ shareToken: "tok", fileId: "f1" });

  eq("client: share/get/content sends Authorization", requests[0].headers.Authorization, `Bearer ${futureJwt}`);
  eq("client: file/get path", requests[1].url.pathname, "/api/drive/v1/file/get");
  eq("client: file/get sends same Authorization", requests[1].headers.Authorization, `Bearer ${futureJwt}`);
  ok("client: direct url resolved", resolved.url.includes("auth_key=f1"));

  // ログアウト後は Authorization を付けない
  await clearLinkexAuth();
  const loggedOut = makeRecordingClient(createLinkexAuthConfig());
  await loggedOut.client.getContent({ shareToken: "tok" });
  await loggedOut.client.getFile({ shareToken: "tok", fileId: "f1" });
  eq("client: no Authorization on content when logged out", "Authorization" in loggedOut.requests[0].headers, false);
  eq("client: no Authorization on file when logged out", "Authorization" in loggedOut.requests[1].headers, false);

  // file.url が空のときのメッセージ分岐（未ログイン）
  await expectLinkexError(
    "client: empty url while logged out asks to log in",
    () => loggedOut.client.resolveDirectUrl({ shareToken: "tok", fileId: "empty" }),
    (error) =>
      error.message.includes("動画URLを取得できませんでした") &&
      error.message.includes("設定画面の「Linkex にログイン」からログインしてください"),
  );

  // 期限切れトークン
  const pastJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) - 3600 });
  await saveLinkexAuth({ token: pastJwt, savedAtMs: NOW });
  const expired = makeRecordingClient(createLinkexAuthConfig());
  await expectLinkexError(
    "client: empty url with expired token suggests re-login",
    () => expired.client.resolveDirectUrl({ shareToken: "tok", fileId: "empty" }),
    (error) => error.message.includes("ログイン期限が切れている可能性があります。設定画面から再ログインしてください。"),
  );

  // 期限内トークンなのに空
  await saveLinkexAuth({ token: futureJwt, savedAtMs: NOW });
  const active = makeRecordingClient(createLinkexAuthConfig());
  await expectLinkexError(
    "client: empty url with active token suggests re-login or retry",
    () => active.client.resolveDirectUrl({ shareToken: "tok", fileId: "empty" }),
    (error) =>
      error.message.includes("動画URLを取得できませんでした") &&
      error.message.includes("再ログインするか、時間をおいて再度お試しください"),
  );

  // authStatus を渡さなくても auth の値（Bearer 付き JWT）から期限切れを判定できる
  const expiredNoStatus = makeRecordingClient({
    auth: () => ({ authorization: `Bearer ${pastJwt}` }),
  });
  await expectLinkexError(
    "client: derives expiry from auth JWT when authStatus is omitted",
    () => expiredNoStatus.client.resolveDirectUrl({ shareToken: "tok", fileId: "empty" }),
    (error) => error.message.includes("ログイン期限が切れている可能性があります"),
  );

  // authStatus が指定されていればそちらを優先する
  const statusOverride = makeRecordingClient({
    auth: () => ({ authorization: `Bearer ${pastJwt}` }),
    authStatus: () => "active",
  });
  await expectLinkexError(
    "client: authStatus overrides auth-derived status",
    () => statusOverride.client.resolveDirectUrl({ shareToken: "tok", fileId: "empty" }),
    (error) => error.message.includes("再ログインするか、時間をおいて再度お試しください"),
  );

  // exp が無い不透明トークンは期限内扱い（active）
  const opaque = makeRecordingClient({
    auth: () => ({ authorization: "Bearer opaque-token" }),
  });
  await expectLinkexError(
    "client: opaque token without exp is treated as active",
    () => opaque.client.resolveDirectUrl({ shareToken: "tok", fileId: "empty" }),
    (error) => error.message.includes("再ログインするか、時間をおいて再度お試しください"),
  );

  await clearLinkexAuth();
}

// ---- client: 401/403 auth errors are natural Japanese ----
{
  const code401 = createLinkexClient({
    fetchImpl: async () => jsonResponse({ code: 401, message: "unauthorized" }),
  });
  await expectLinkexError(
    "client: code 401 asks to log in",
    () => code401.getFile({ shareToken: "tok", fileId: "f1" }),
    (error) => error.code === 401 && error.message.includes("ログインが必要です") && error.message.includes("Linkex にログイン"),
  );

  const code403 = createLinkexClient({
    fetchImpl: async () => jsonResponse({ code: 403, message: "forbidden" }),
  });
  await expectLinkexError(
    "client: code 403 asks to log in",
    () => code403.getContent({ shareToken: "tok" }),
    (error) => error.code === 403 && error.message.includes("ログインが必要です"),
  );

  const http401 = createLinkexClient({
    fetchImpl: async () => new Response("unauthorized", { status: 401 }),
  });
  await expectLinkexError(
    "client: HTTP 401 asks to log in",
    () => http401.getContent({ shareToken: "tok" }),
    (error) => error.code === 401 && error.message.includes("ログインが必要です"),
  );

  // 既存の HTTP 502 メッセージは変わらない
  const http502 = createLinkexClient({
    fetchImpl: async () => new Response("bad gateway", { status: 502 }),
  });
  await expectLinkexError(
    "client: HTTP 502 still mentions HTTP 502",
    () => http502.getContent({ shareToken: "tok" }),
    (error) => error.message.includes("HTTP 502") && error.code === undefined,
  );
}

// ---- resolver: default client wiring (global fetch mock) ----
{
  const futureJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600, iss: "linkex" });
  await saveLinkexAuth({ token: futureJwt, savedAtMs: NOW });

  const originalFetch = globalThis.fetch;
  const captured: RecordedRequest[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url,
    );
    captured.push({
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    return jsonResponse({
      code: 0,
      message: "OK",
      data: {
        file: {
          id: url.searchParams.get("file_id"),
          type: "video",
          name: "v.mov",
          url: "https://file.getvideo.tools/pool/pub/x/1?uid=1&ip=1.2.3.4&auth_key=default-client",
        },
      },
    });
  }) as typeof fetch;

  try {
    const source: MediaSource = {
      provider: "linkex",
      shareToken: "share-token",
      fileId: "v1",
    };

    const url = await resolveMediaSource(source);
    ok("resolver: default client resolves direct url", url.includes("auth_key=default-client"));
    eq("resolver: default client sends Authorization", captured[0]?.headers.Authorization, `Bearer ${futureJwt}`);

    // ログアウト後に同じ既定クライアントが Authorization を付けないこと
    await clearLinkexAuth();
    await resolveMediaSource(source);
    eq("resolver: default client omits Authorization after logout", "Authorization" in (captured[1]?.headers ?? {}), false);
  } finally {
    globalThis.fetch = originalFetch;
    await clearLinkexAuth();
  }
}

// ---- adapter: default client wiring on extraction (share/get/content carries token) ----
{
  const futureJwt = makeJwt({ exp: Math.floor(Date.now() / 1000) + 3600, iss: "linkex" });
  await saveLinkexAuth({ token: futureJwt, savedAtMs: NOW });

  const originalFetch = globalThis.fetch;
  const captured: RecordedRequest[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url,
    );
    captured.push({
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });

    if (url.pathname.endsWith("/share/get/content")) {
      return jsonResponse(paged([video("ev1")]));
    }
    return jsonResponse({ code: 0, message: "OK", data: {} });
  }) as typeof fetch;

  try {
    const registry = new AdapterRegistry();
    registry.register(createLinkexAdapter());
    const engine = new ScraperEngine({ registry });
    const result = await engine.scrape("https://www.linkex.io/f/auth-token");

    eq("adapter: extracted item", result.items.length, 1);
    eq("adapter: share/get/content sends Authorization", captured[0]?.headers.Authorization, `Bearer ${futureJwt}`);
    eq("adapter: page HTML is not fetched", captured.every((req) => !req.url.hostname.endsWith("linkex.io") || req.url.hostname === "prod.linkex.io"), true);
  } finally {
    globalThis.fetch = originalFetch;
    await clearLinkexAuth();
  }
}

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} linkex-auth test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} linkex-auth checks passed`);
