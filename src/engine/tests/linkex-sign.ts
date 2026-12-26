/**
 * Verification script for Linkex request signing (pure TS MD5 / X-LinkInflu-Ts /
 * X-LinkInflu-Sign) and token refresh (POST /api/auth/v1/token/refresh,
 * single-flight auto refresh & one-time retry in resolveMediaSource).
 *
 * 署名キーは必ずダミー文字列だけを使う（実キーはコード・テストに書かない）。
 *
 * Run: bun src/engine/tests/linkex-sign.ts
 */

// @ts-expect-error: bun 実行時のみ使う比較用の node:crypto（tsconfig に node 型が無いため型チェックは除外）
import { createHash } from "node:crypto";

import {
  buildLinkexHeaders,
  buildLinkexRequestHeaders,
  buildLinkexSignedHeaders,
  createLinkexClient,
  LINKEX_BASE_URL,
  LINKEX_SIGN_KEY_MISSING_MESSAGE,
  LinkexApiError,
  LinkexEmptyUrlError,
  LinkexSignKeyMissingError,
  md5Hex,
  refreshLinkexToken,
  resolveLinkexSignKey,
} from "../clients/linkex";
import type { MediaSource } from "../types";
import {
  LINKEX_REFRESH_FAILED_MESSAGE,
  LinkexRefreshError,
  canRefreshLinkexAuth,
  clearLinkexAuth,
  forceRefreshLinkexAuth,
  getCachedLinkexAuth,
  refreshLinkexAuthIfNeeded,
  saveLinkexAuth,
} from "../../lib/linkex-auth";
import { resolveMediaSource } from "../../lib/media-resolver";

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
  console.error(`FAIL ${name}`);
}

/** テスト専用のダミー署名キー（実キーではない） */
const DUMMY_KEY = "test-dummy-sign-key";
const OTHER_KEY = "another-dummy-sign-key";

function setEnvKey(value: string | undefined): void {
  if (value === undefined) {
    delete process.env.EXPO_PUBLIC_LINKEX_SIGN_KEY;
  } else {
    process.env.EXPO_PUBLIC_LINKEX_SIGN_KEY = value;
  }
}

function refMd5(text: string): string {
  return createHash("md5").update(text, "utf8").digest("hex");
}

interface RefSignInput {
  method?: string;
  path: string;
  headers?: Record<string, string | undefined>;
  body?: string;
  ts: string | number;
  signKey: string;
}

/** node:crypto を使った独立参照実装（資料の計算式をそのまま写した検証用） */
function refSignedHeaders(input: RefSignInput): {
  ts: string;
  sign: string;
} {
  const method = (input.method ?? "GET").toUpperCase();
  const ts = String(input.ts);
  const normalized: Record<string, string> = {};
  if (input.headers) {
    for (const [key, value] of Object.entries(input.headers)) {
      if (value != null) normalized[key.toLowerCase()] = String(value);
    }
  }
  normalized["x-linkinflu-ts"] = ts;
  delete normalized["x-linkinflu-sign"];

  const entries = Object.entries(normalized)
    .filter(([key]) => key.startsWith("x-linkinflu-"))
    .map(([key, value]) => `${key}=${value}`)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const headerHash = refMd5(entries.join("&"));
  const bodyHash = ["POST", "PUT", "PATCH"].includes(method)
    ? refMd5(input.body ?? "")
    : "";
  const sign = refMd5(
    `path=${input.path}&header=${headerHash}&body=${bodyHash}&key=${input.signKey}`,
  );
  return { ts, sign };
}

function headersOf(init?: RequestInit): Record<string, string> {
  const headers = init?.headers;
  if (!headers || Array.isArray(headers) || headers instanceof Headers) {
    return {};
  }
  return headers as Record<string, string>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeJwt(payload: Record<string, unknown>): string {
  const enc = (value: unknown) =>
    btoa(JSON.stringify(value))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${enc({ alg: "HS256", typ: "JWT" })}.${enc(payload)}.test-signature`;
}

const NOW_SEC = Math.floor(Date.now() / 1000);
const EXPIRED_JWT = makeJwt({ exp: NOW_SEC - 3600, iss: "linkex" });
const FRESH_JWT = makeJwt({ exp: NOW_SEC + 3600, iss: "linkex" });
const FRESH_JWT_2 = makeJwt({ exp: NOW_SEC + 7200, iss: "linkex" });

const LINKEX_SOURCE: MediaSource = {
  provider: "linkex",
  shareToken: "share-token",
  fileId: "v1",
};

async function expectError(
  name: string,
  run: () => Promise<unknown>,
  check: (error: unknown) => boolean,
): Promise<void> {
  try {
    await run();
    failures.push(`${name}: expected error but resolved`);
    console.error(`FAIL ${name}: expected error`);
  } catch (error) {
    ok(name, check(error));
  }
}

// ================================================================
// 1. 純粋TS MD5（RFC 1321 公式テストベクター + node:crypto 一致）
// ================================================================
{
  const vectors: [string, string][] = [
    ["", "d41d8cd98f00b204e9800998ecf8427e"],
    ["a", "0cc175b9c0f1b6a831c399e269772661"],
    ["abc", "900150983cd24fb0d6963f7d28e17f72"],
    ["message digest", "f96b697d7cb7938d525a2f31aaf161d0"],
    ["abcdefghijklmnopqrstuvwxyz", "c3fcd3d76192e4007dfb496cca67e13b"],
    [
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
      "d174ab98d277d9f5a5611c2c9f419d9f",
    ],
    [
      "12345678901234567890123456789012345678901234567890123456789012345678901234567890",
      "57edf4a22be3c955ac49da2e2107b67a",
    ],
  ];

  for (const [input, expected] of vectors) {
    eq(`md5 rfc1321: ${JSON.stringify(input)}`, md5Hex(input), expected);
  }

  // パディング境界（55/56/57/63/64/65 バイト）と長文
  const boundaryInputs = ["a", "b", "c", "d", "e", "f"].map((ch, i) =>
    ch.repeat([55, 56, 57, 63, 64, 65][i]),
  );
  const sampleInputs: string[] = [
    "",
    "hello world",
    "Linkex API signing テスト",
    "日本語のファイル名 076452879183.mov",
    "絵文字 🎬🔥👨‍👩‍👧‍👦 テスト",
    "/api/drive/v1/file/get?file_id=abc&share_token=xyz",
    "a".repeat(1000),
    "あ".repeat(513),
    "0123456789".repeat(200),
    "x".repeat(3333) + "終わり🎉",
    ...boundaryInputs,
  ];

  for (const sample of sampleInputs) {
    const actual = md5Hex(sample);
    eq(
      `md5 matches node:crypto: len=${sample.length} sample=${JSON.stringify(sample.slice(0, 12))}`,
      actual,
      refMd5(sample),
    );
    ok(
      `md5 format: lowercase 32 hex (len=${sample.length})`,
      /^[0-9a-f]{32}$/.test(actual),
    );
  }

  // 孤立サロゲートは U+FFFD に置換（Node の Buffer.from(str, "utf8") と同じ扱い）
  eq("md5 lone surrogate matches node", md5Hex("a\ud800b"), refMd5("a\ud800b"));
  eq("md5 every output differs per input", md5Hex("abc") === md5Hex("abd"), false);
}

// ================================================================
// 2. buildLinkexSignedHeaders（計算式・正規化・ソート・sign除外）
// ================================================================
{
  setEnvKey(undefined);

  // --- GET: ヘッダー正規化・ソート・x-linkinflu-sign 除外を文字列で固定 ---
  const inputHeaders = {
    "X-LinkInflu-App": "linkex",
    "x-linkinflu-app-lang": "ja",
    "X-LinkInflu-Sign": "must-be-excluded",
    "X-LinkInflu-Other": undefined,
    Authorization: "Bearer should-not-affect-sign",
    Accept: "application/json, text/plain, */*",
  };
  const ts = "1798249178";
  const path = "/api/drive/v1/file/get?file_id=v1&share_token=share-token";
  const signed = buildLinkexSignedHeaders({
    method: "GET",
    path,
    headers: inputHeaders,
    body: "ignored-for-get",
    ts,
    signKey: DUMMY_KEY,
  });

  // 手で並べた期待値（x-linkinflu-* のみ・小文字・コードポイント昇順・sign は除外）
  // 注: "x-linkinflu-app-lang=ja" は '-' (45) < '=' (61) なので "x-linkinflu-app=linkex" より前
  const manualHeaderString =
    "x-linkinflu-app-lang=ja&x-linkinflu-app=linkex&x-linkinflu-ts=1798249178";
  const manualHeaderHash = refMd5(manualHeaderString);
  const manualSign = refMd5(
    `path=${path}&header=${manualHeaderHash}&body=&key=${DUMMY_KEY}`,
  );

  eq("sign GET: ts header", signed["X-LinkInflu-Ts"], ts);
  eq("sign GET: sign matches manual formula", signed["X-LinkInflu-Sign"], manualSign);
  eq(
    "sign GET: no extra headers returned",
    Object.keys(signed).sort(),
    ["X-LinkInflu-Sign", "X-LinkInflu-Ts"].sort(),
  );
  eq(
    "sign GET: matches reference implementation",
    signed["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "GET",
      path,
      headers: inputHeaders,
      ts,
      signKey: DUMMY_KEY,
    }).sign,
  );
  ok("sign GET: lowercase 32 hex", /^[0-9a-f]{32}$/.test(signed["X-LinkInflu-Sign"]));

  // ソート順が効いていること（逆順のヘッダーを渡しても同じ署名になる）
  const reordered = buildLinkexSignedHeaders({
    method: "GET",
    path,
    headers: {
      "X-LinkInflu-App-Lang": "ja",
      "X-LinkInflu-App": "linkex",
    },
    ts,
    signKey: DUMMY_KEY,
  });
  eq("sign GET: header order does not matter", reordered["X-LinkInflu-Sign"], manualSign);

  // x-linkinflu-sign を入力に入れても除外される
  const withSignIncluded = buildLinkexSignedHeaders({
    method: "GET",
    path,
    headers: {
      "X-LinkInflu-App": "linkex",
      "X-LinkInflu-App-Lang": "ja",
      "X-LinkInflu-Sign": "different-value",
    },
    ts,
    signKey: DUMMY_KEY,
  });
  eq(
    "sign GET: x-linkinflu-sign is excluded from header hash",
    withSignIncluded["X-LinkInflu-Sign"],
    manualSign,
  );

  // x-linkinflu- でないヘッダーは署名対象外
  const nonPrefix = buildLinkexSignedHeaders({
    method: "GET",
    path,
    headers: {
      "X-LinkInflu-App": "linkex",
      "X-LinkInflu-App-Lang": "ja",
      Authorization: "Bearer abc",
      Origin: "https://www.linkex.io",
      Referer: "https://www.linkex.io/",
      Accept: "*/*",
    },
    ts,
    signKey: DUMMY_KEY,
  });
  eq(
    "sign GET: non x-linkinflu headers are ignored",
    nonPrefix["X-LinkInflu-Sign"],
    manualSign,
  );

  // パスのクエリ文字列が署名に含まれる
  const otherQuery = buildLinkexSignedHeaders({
    method: "GET",
    path: "/api/drive/v1/file/get?file_id=v2&share_token=share-token",
    headers: { "X-LinkInflu-App": "linkex", "X-LinkInflu-App-Lang": "ja" },
    ts,
    signKey: DUMMY_KEY,
  });
  ok(
    "sign GET: query string is part of signed path",
    otherQuery["X-LinkInflu-Sign"] !== manualSign,
  );
  eq(
    "sign GET: different query matches reference",
    otherQuery["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "GET",
      path: "/api/drive/v1/file/get?file_id=v2&share_token=share-token",
      headers: { "X-LinkInflu-App": "linkex", "X-LinkInflu-App-Lang": "ja" },
      ts,
      signKey: DUMMY_KEY,
    }).sign,
  );

  // --- POST / PUT / PATCH は body の MD5 を含む ---
  const postPath = "/api/auth/v1/token/refresh";
  const postBody = JSON.stringify({ refresh_token: "dummy-refresh-token" });
  const postHeaders = {
    "X-LinkInflu-App": "linkex",
    "X-LinkInflu-App-Lang": "ja",
  };
  const postSigned = buildLinkexSignedHeaders({
    method: "post",
    path: postPath,
    headers: postHeaders,
    body: postBody,
    ts,
    signKey: DUMMY_KEY,
  });
  eq(
    "sign POST: matches reference (lowercase method accepted)",
    postSigned["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "POST",
      path: postPath,
      headers: postHeaders,
      body: postBody,
      ts,
      signKey: DUMMY_KEY,
    }).sign,
  );
  eq(
    "sign POST: body hash equals md5(body) in final string",
    postSigned["X-LinkInflu-Sign"],
    refMd5(
      `path=${postPath}&header=${refMd5("x-linkinflu-app-lang=ja&x-linkinflu-app=linkex&x-linkinflu-ts=1798249178")}&body=${refMd5(postBody)}&key=${DUMMY_KEY}`,
    ),
  );

  const postNoBody = buildLinkexSignedHeaders({
    method: "POST",
    path: postPath,
    headers: postHeaders,
    ts,
    signKey: DUMMY_KEY,
  });
  eq(
    "sign POST: missing body uses md5('')",
    postNoBody["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "POST",
      path: postPath,
      headers: postHeaders,
      body: "",
      ts,
      signKey: DUMMY_KEY,
    }).sign,
  );
  ok(
    "sign POST: no body differs from with body",
    postNoBody["X-LinkInflu-Sign"] !== postSigned["X-LinkInflu-Sign"],
  );

  for (const method of ["PUT", "PATCH"]) {
    const signedMethod = buildLinkexSignedHeaders({
      method,
      path: postPath,
      headers: postHeaders,
      body: postBody,
      ts,
      signKey: DUMMY_KEY,
    });
    eq(
      `sign ${method}: body is hashed`,
      signedMethod["X-LinkInflu-Sign"],
      refSignedHeaders({
        method,
        path: postPath,
        headers: postHeaders,
        body: postBody,
        ts,
        signKey: DUMMY_KEY,
      }).sign,
    );
  }
  for (const method of ["GET", "DELETE", "HEAD"]) {
    const signedMethod = buildLinkexSignedHeaders({
      method,
      path: postPath,
      headers: postHeaders,
      body: postBody,
      ts,
      signKey: DUMMY_KEY,
    });
    eq(
      `sign ${method}: body is NOT hashed`,
      signedMethod["X-LinkInflu-Sign"],
      refSignedHeaders({
        method,
        path: postPath,
        headers: postHeaders,
        ts,
        signKey: DUMMY_KEY,
      }).sign,
    );
  }

  // 日本語・絵文字を含む body でも node:crypto と一致（UTF-8 MD5）
  const unicodeBody = JSON.stringify({ refresh_token: "トークン🎬" });
  const unicodeSigned = buildLinkexSignedHeaders({
    method: "POST",
    path: postPath,
    headers: postHeaders,
    body: unicodeBody,
    ts,
    signKey: DUMMY_KEY,
  });
  eq(
    "sign POST: UTF-8 body matches reference",
    unicodeSigned["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "POST",
      path: postPath,
      headers: postHeaders,
      body: unicodeBody,
      ts,
      signKey: DUMMY_KEY,
    }).sign,
  );

  // --- ts 省略時は現在時刻（Unix秒） ---
  const beforeSec = Math.floor(Date.now() / 1000);
  const defaultTs = buildLinkexSignedHeaders({
    method: "GET",
    path,
    headers: postHeaders,
    signKey: DUMMY_KEY,
  });
  const afterSec = Math.floor(Date.now() / 1000);
  const tsNum = Number(defaultTs["X-LinkInflu-Ts"]);
  ok(
    "sign ts: defaults to current unix seconds",
    tsNum >= beforeSec && tsNum <= afterSec,
  );
  eq(
    "sign ts: signature matches that ts",
    defaultTs["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "GET",
      path,
      headers: postHeaders,
      ts: defaultTs["X-LinkInflu-Ts"],
      signKey: DUMMY_KEY,
    }).sign,
  );

  // --- 署名キーの解決順（明示 → 環境変数 → 未設定エラー） ---
  setEnvKey(DUMMY_KEY);
  eq("sign key: env key resolved", resolveLinkexSignKey(), DUMMY_KEY);
  eq(
    "sign key: env key is used when signKey omitted",
    buildLinkexSignedHeaders({
      method: "GET",
      path,
      headers: postHeaders,
      ts,
    })["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "GET",
      path,
      headers: postHeaders,
      ts,
      signKey: DUMMY_KEY,
    }).sign,
  );
  eq(
    "sign key: explicit signKey wins over env",
    buildLinkexSignedHeaders({
      method: "GET",
      path,
      headers: postHeaders,
      ts,
      signKey: OTHER_KEY,
    })["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "GET",
      path,
      headers: postHeaders,
      ts,
      signKey: OTHER_KEY,
    }).sign,
  );
  eq(
    "sign key: whitespace explicit falls back to env",
    buildLinkexSignedHeaders({
      method: "GET",
      path,
      headers: postHeaders,
      ts,
      signKey: "   ",
    })["X-LinkInflu-Sign"],
    manualSign,
  );

  setEnvKey(undefined);
  eq("sign key: no env -> resolve throws", (() => {
    try {
      resolveLinkexSignKey();
      return "no-throw";
    } catch (error) {
      return error instanceof LinkexSignKeyMissingError ? "missing" : "other";
    }
  })(), "missing");

  let missingError: unknown;
  try {
    buildLinkexSignedHeaders({ method: "GET", path, headers: postHeaders, ts });
  } catch (error) {
    missingError = error;
  }
  ok(
    "sign key: missing throws LinkexSignKeyMissingError",
    missingError instanceof LinkexSignKeyMissingError,
  );
  ok(
    "sign key: missing error is also LinkexApiError",
    missingError instanceof LinkexApiError,
  );
  eq(
    "sign key: missing error message",
    (missingError as Error).message,
    LINKEX_SIGN_KEY_MISSING_MESSAGE,
  );
  eq(
    "sign key: missing error message text",
    (missingError as Error).message,
    "Linkexの署名キーが設定されていません（EXPO_PUBLIC_LINKEX_SIGN_KEY）。",
  );
}

// ================================================================
// 3. buildLinkexRequestHeaders（署名の付与・手動 ts/sign 互換）
// ================================================================
{
  setEnvKey(DUMMY_KEY);

  const base = buildLinkexHeaders();
  eq("request headers: base has no ts", "X-LinkInflu-Ts" in base, false);
  eq("request headers: base has no sign", "X-LinkInflu-Sign" in base, false);

  const unsigned = buildLinkexRequestHeaders({
    method: "GET",
    path: "/api/drive/v1/share/get/content?share_token=t",
    signed: false,
    signKey: DUMMY_KEY,
  });
  eq("request headers: unsigned has no ts", "X-LinkInflu-Ts" in unsigned, false);
  eq("request headers: unsigned has no sign", "X-LinkInflu-Sign" in unsigned, false);
  eq("request headers: unsigned has app", unsigned["X-LinkInflu-App"], "linkex");

  const path =
    "/api/drive/v1/file/get?file_id=v1&share_token=share-token";
  const signed = buildLinkexRequestHeaders(
    { method: "GET", path, signed: true, signKey: DUMMY_KEY },
    { authorization: "Bearer token-1" },
  );
  eq("request headers: signed has authorization", signed.Authorization, "Bearer token-1");
  ok("request headers: signed has ts", typeof signed["X-LinkInflu-Ts"] === "string");
  eq(
    "request headers: signed sign matches reference over returned headers",
    signed["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "GET",
      path,
      headers: signed,
      ts: signed["X-LinkInflu-Ts"],
      signKey: DUMMY_KEY,
    }).sign,
  );

  // Authorization は署名対象（x-linkinflu-* 以外）に入らない
  const signedNoAuthForTs = buildLinkexRequestHeaders({
    method: "GET",
    path,
    signed: true,
    signKey: DUMMY_KEY,
  }, { authorization: "Bearer completely-different" });
  eq(
    "request headers: Authorization does not change signature",
    signedNoAuthForTs["X-LinkInflu-Sign"],
    signed["X-LinkInflu-Sign"],
  );

  // 手動 ts + sign が両方あれば優先（既存テスト互換）
  const manual = buildLinkexRequestHeaders(
    { method: "GET", path, signed: true, signKey: DUMMY_KEY },
    { authorization: "Bearer t", ts: "1", sign: "manual-sign-value" },
  );
  eq("request headers: manual ts kept", manual["X-LinkInflu-Ts"], "1");
  eq("request headers: manual sign kept", manual["X-LinkInflu-Sign"], "manual-sign-value");

  // 手動 ts のみなら、その ts で署名を生成する
  const manualTsOnly = buildLinkexRequestHeaders(
    { method: "GET", path, signed: true, signKey: DUMMY_KEY },
    { authorization: "Bearer t", ts: "1234567890" },
  );
  eq("request headers: manual ts used for generated sign", manualTsOnly["X-LinkInflu-Ts"], "1234567890");
  eq(
    "request headers: sign generated with manual ts",
    manualTsOnly["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "GET",
      path,
      headers: manualTsOnly,
      ts: "1234567890",
      signKey: DUMMY_KEY,
    }).sign,
  );

  // 署名キー未設定: signed だけがエラー、unsigned は通る
  setEnvKey(undefined);
  const unsignedNoKey = buildLinkexRequestHeaders({
    method: "GET",
    path: "/api/drive/v1/share/get/content?share_token=t",
    signed: false,
  });
  eq("request headers: unsigned works without sign key", unsignedNoKey["X-LinkInflu-App"], "linkex");
  let headerMissing: unknown;
  try {
    buildLinkexRequestHeaders({ method: "GET", path, signed: true });
  } catch (error) {
    headerMissing = error;
  }
  ok(
    "request headers: signed without key throws missing-key error",
    headerMissing instanceof LinkexSignKeyMissingError &&
      (headerMissing as Error).message === LINKEX_SIGN_KEY_MISSING_MESSAGE,
  );

  setEnvKey(DUMMY_KEY);
}

// ================================================================
// 4. client: /file/get は署名付き、/share/get/content は署名なし
// ================================================================
{
  setEnvKey(DUMMY_KEY);

  const requested: { url: URL; init?: RequestInit }[] = [];
  const client = createLinkexClient({
    auth: { authorization: "Bearer token-abc" },
    signKey: DUMMY_KEY,
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      requested.push({ url, init });

      if (url.pathname.endsWith("/share/get/content")) {
        return jsonResponse({
          code: 0,
          message: "OK",
          data: { list: [], pagination: {} },
        });
      }
      if (url.pathname.endsWith("/file/get")) {
        return jsonResponse({
          code: 0,
          message: "OK",
          data: {
            file: {
              id: url.searchParams.get("file_id"),
              type: "video",
              name: "v.mov",
              url: "https://file.getvideo.tools/pool/pub/x/1?auth_key=abc",
            },
          },
        });
      }
      return jsonResponse({ code: 404, message: "not found" });
    },
  });

  await client.getContent({ shareToken: "share token" });
  const contentHeaders = headersOf(requested[0].init);
  eq("client content: not signed (ts)", "X-LinkInflu-Ts" in contentHeaders, false);
  eq("client content: not signed (sign)", "X-LinkInflu-Sign" in contentHeaders, false);
  eq("client content: Authorization kept", contentHeaders.Authorization, "Bearer token-abc");

  const resolved = await client.resolveDirectUrl({
    shareToken: "share token",
    fileId: "file/1",
  });
  ok("client file/get: resolved url", resolved.url.includes("auth_key=abc"));

  const fileRequest = requested[1];
  const fileHeaders = headersOf(fileRequest.init);
  const signedPath = `${fileRequest.url.pathname}${fileRequest.url.search}`;
  ok(
    "client file/get: path includes query",
    signedPath === "/api/drive/v1/file/get?file_id=file%2F1&share_token=share+token",
  );
  eq(
    "client file/get: signature matches URL pathname+search",
    fileHeaders["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "GET",
      path: signedPath,
      headers: fileHeaders,
      ts: fileHeaders["X-LinkInflu-Ts"],
      signKey: DUMMY_KEY,
    }).sign,
  );
  ok("client file/get: ts is unix seconds", /^\d{10}$/.test(fileHeaders["X-LinkInflu-Ts"]));
  eq("client file/get: Authorization kept", fileHeaders.Authorization, "Bearer token-abc");
  eq("client file/get: app header", fileHeaders["X-LinkInflu-App"], "linkex");
  eq("client file/get: lang header", fileHeaders["X-LinkInflu-App-Lang"], "ja");

  // 署名キー未設定: share/get/content は成功し、/file/get は fetch せずエラー
  setEnvKey(undefined);
  const calls: string[] = [];
  const noKeyClient = createLinkexClient({
    auth: { authorization: "Bearer token-abc" },
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      return jsonResponse({ code: 0, message: "OK", data: { list: [] } });
    },
  });

  await noKeyClient.getContent({ shareToken: "tok" });
  eq("no sign key: share/get/content still works", calls, ["/api/drive/v1/share/get/content"]);

  await expectError(
    "no sign key: file/get throws missing-key error",
    () => noKeyClient.getFile({ shareToken: "tok", fileId: "v1" }),
    (error) =>
      error instanceof LinkexSignKeyMissingError &&
      error.message ===
        "Linkexの署名キーが設定されていません（EXPO_PUBLIC_LINKEX_SIGN_KEY）。",
  );
  eq("no sign key: file/get does not call fetch", calls.length, 1);

  await expectError(
    "no sign key: resolveDirectUrl throws missing-key error",
    () => noKeyClient.resolveDirectUrl({ shareToken: "tok", fileId: "v1" }),
    (error) =>
      error instanceof LinkexApiError &&
      error.message.includes("署名キーが設定されていません"),
  );

  await expectError(
    "no sign key: refreshToken throws missing-key error",
    () => noKeyClient.refreshToken("refresh-old"),
    (error) =>
      error instanceof LinkexSignKeyMissingError &&
      error.message === LINKEX_SIGN_KEY_MISSING_MESSAGE,
  );
  eq("no sign key: refreshToken does not call fetch", calls.length, 1);

  // 環境変数からキーを読む経路（signKey を client config に渡さない）
  setEnvKey(DUMMY_KEY);
  const envClient = createLinkexClient({
    auth: { authorization: "Bearer token-abc" },
    fetchImpl: async () =>
      jsonResponse({
        code: 0,
        message: "OK",
        data: { file: { id: "v1", url: "https://example.test/v?auth_key=1" } },
      }),
  });
  await envClient.getFile({ shareToken: "tok", fileId: "v1" });
  passed += 1;

  await clearLinkexAuth();
}

// ================================================================
// 5. client: refreshToken（POST /api/auth/v1/token/refresh）
// ================================================================
{
  setEnvKey(DUMMY_KEY);

  const requested: { url: URL; init?: RequestInit }[] = [];
  const client = createLinkexClient({
    // auth を渡しても refresh には Authorization を付けない（skipAuth）
    auth: { authorization: "Bearer must-not-be-sent" },
    signKey: DUMMY_KEY,
    fetchImpl: async (input, init) => {
      requested.push({ url: new URL(String(input)), init });
      return jsonResponse({
        code: 0,
        message: "OK",
        data: {
          access_token: FRESH_JWT,
          refresh_token: "refresh-new",
        },
      });
    },
  });

  const result = await client.refreshToken("refresh-old");
  eq("refresh: result accessToken", result.accessToken, FRESH_JWT);
  eq("refresh: result refreshToken", result.refreshToken, "refresh-new");
  eq("refresh: one request", requested.length, 1);

  const req = requested[0];
  eq("refresh: URL", `${req.url.origin}${req.url.pathname}`, `${LINKEX_BASE_URL}/api/auth/v1/token/refresh`);
  eq("refresh: no query", req.url.search, "");
  eq("refresh: method POST", req.init?.method, "POST");
  eq("refresh: body is snake_case json", req.init?.body, JSON.stringify({ refresh_token: "refresh-old" }));

  const headers = headersOf(req.init);
  eq("refresh: no Authorization header", "Authorization" in headers, false);
  eq("refresh: content-type", headers["Content-Type"], "application/json");
  eq("refresh: accept", headers.Accept, "application/json, text/plain, */*");
  eq("refresh: origin", headers.Origin, "https://www.linkex.io");
  eq("refresh: referer", headers.Referer, "https://www.linkex.io/");
  eq("refresh: app header", headers["X-LinkInflu-App"], "linkex");
  eq("refresh: lang header", headers["X-LinkInflu-App-Lang"], "ja");
  ok("refresh: ts header present", /^\d{10}$/.test(headers["X-LinkInflu-Ts"]));
  eq(
    "refresh: POST signature includes body MD5",
    headers["X-LinkInflu-Sign"],
    refSignedHeaders({
      method: "POST",
      path: "/api/auth/v1/token/refresh",
      headers,
      body: JSON.stringify({ refresh_token: "refresh-old" }),
      ts: headers["X-LinkInflu-Ts"],
      signKey: DUMMY_KEY,
    }).sign,
  );

  // 新しい refresh_token が空・省略なら既存を維持
  const noNewRefresh = createLinkexClient({
    signKey: DUMMY_KEY,
    fetchImpl: async () =>
      jsonResponse({ code: 0, data: { access_token: FRESH_JWT_2 } }),
  });
  eq(
    "refresh: missing refresh_token keeps existing",
    await noNewRefresh.refreshToken("refresh-keep"),
    { accessToken: FRESH_JWT_2, refreshToken: "refresh-keep" },
  );

  const emptyNewRefresh = createLinkexClient({
    signKey: DUMMY_KEY,
    fetchImpl: async () =>
      jsonResponse({ code: 0, data: { access_token: FRESH_JWT, refresh_token: "  " } }),
  });
  eq(
    "refresh: empty refresh_token keeps existing",
    await emptyNewRefresh.refreshToken("refresh-keep-2"),
    { accessToken: FRESH_JWT, refreshToken: "refresh-keep-2" },
  );

  // --- エラー系: メッセージにトークン・署名キーの値を含めない ---
  const assertNoSecrets = (
    name: string,
    error: unknown,
    expectedCode?: number,
  ) => {
    const message = error instanceof Error ? error.message : String(error);
    ok(
      `${name}: is LinkexApiError with message`,
      error instanceof LinkexApiError && message.length > 0,
    );
    if (expectedCode !== undefined) {
      eq(`${name}: code`, (error as LinkexApiError).code, expectedCode);
    }
    ok(`${name}: message has no refresh token`, !message.includes("refresh-secret-value"));
    ok(`${name}: message has no access token`, !message.includes(FRESH_JWT));
    ok(`${name}: message has no sign key`, !message.includes(DUMMY_KEY));
  };

  await expectError(
    "refresh: code !== 0",
    () =>
      createLinkexClient({
        signKey: DUMMY_KEY,
        fetchImpl: async () =>
          jsonResponse({ code: 40100, message: "refresh-secret-value invalid" }),
      }).refreshToken("refresh-secret-value"),
    (error) => {
      assertNoSecrets("refresh code error", error, 40100);
      ok(
        "refresh code error: message mentions code",
        (error as Error).message.includes("40100"),
      );
      return true;
    },
  );

  await expectError(
    "refresh: missing access_token",
    () =>
      createLinkexClient({
        signKey: DUMMY_KEY,
        fetchImpl: async () =>
          jsonResponse({ code: 0, data: { refresh_token: "refresh-secret-value" } }),
      }).refreshToken("refresh-secret-value"),
    (error) => {
      assertNoSecrets("refresh missing access_token", error);
      ok(
        "refresh missing access_token: asks to re-login",
        (error as Error).message.includes("再ログイン"),
      );
      return true;
    },
  );

  await expectError(
    "refresh: HTTP 401",
    () =>
      createLinkexClient({
        signKey: DUMMY_KEY,
        fetchImpl: async () => new Response("unauthorized", { status: 401 }),
      }).refreshToken("refresh-secret-value"),
    (error) => {
      assertNoSecrets("refresh HTTP 401", error, 401);
      ok(
        "refresh HTTP 401: message mentions HTTP 401",
        (error as Error).message.includes("HTTP 401"),
      );
      return true;
    },
  );

  await expectError(
    "refresh: invalid JSON",
    () =>
      createLinkexClient({
        signKey: DUMMY_KEY,
        fetchImpl: async () => new Response("not json", { status: 200 }),
      }).refreshToken("refresh-secret-value"),
    (error) => {
      assertNoSecrets("refresh invalid JSON", error);
      ok(
        "refresh invalid JSON: message",
        (error as Error).message.includes("正しい応答が返りませんでした"),
      );
      return true;
    },
  );

  await expectError(
    "refresh: JSON without numeric code",
    () =>
      createLinkexClient({
        signKey: DUMMY_KEY,
        fetchImpl: async () => jsonResponse({ data: {} }),
      }).refreshToken("refresh-secret-value"),
    (error) => {
      assertNoSecrets("refresh invalid response shape", error);
      return true;
    },
  );

  await expectError(
    "refresh: network failure",
    () =>
      createLinkexClient({
        signKey: DUMMY_KEY,
        fetchImpl: async () => {
          throw new Error("socket closed");
        },
      }).refreshToken("refresh-secret-value"),
    (error) => {
      assertNoSecrets("refresh network failure", error);
      ok(
        "refresh network failure: message mentions network",
        (error as Error).message.includes("ネットワーク接続"),
      );
      return true;
    },
  );

  let emptyCalls = 0;
  await expectError(
    "refresh: empty refresh token does not call API",
    () =>
      createLinkexClient({
        signKey: DUMMY_KEY,
        fetchImpl: async () => {
          emptyCalls += 1;
          return jsonResponse({ code: 0, data: { access_token: FRESH_JWT } });
        },
      }).refreshToken("   "),
    (error) =>
      error instanceof LinkexApiError && (error as Error).message.includes("更新できませんでした"),
  );
  eq("refresh: empty token fetch calls", emptyCalls, 0);

  // 単体関数 refreshLinkexToken も使える
  const standalone = await refreshLinkexToken("refresh-old", {
    signKey: DUMMY_KEY,
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      eq("refreshLinkexToken: URL", `${url.origin}${url.pathname}`, `${LINKEX_BASE_URL}/api/auth/v1/token/refresh`);
      eq("refreshLinkexToken: method", init?.method, "POST");
      eq("refreshLinkexToken: no Authorization", "Authorization" in headersOf(init), false);
      return jsonResponse({
        code: 0,
        data: { access_token: FRESH_JWT, refresh_token: "refresh-new" },
      });
    },
  });
  eq("refreshLinkexToken: result", standalone, {
    accessToken: FRESH_JWT,
    refreshToken: "refresh-new",
  });
}

// ================================================================
// 6. linkex-auth: refreshLinkexAuthIfNeeded / forceRefreshLinkexAuth
// ================================================================
{
  setEnvKey(DUMMY_KEY);
  await clearLinkexAuth();

  const originalFetch = globalThis.fetch;
  let refreshCalls = 0;
  let refreshResponse: () => Response = () =>
    jsonResponse({
      code: 0,
      data: { access_token: FRESH_JWT, refresh_token: "refresh-new" },
    });

  globalThis.fetch = (async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/auth/v1/token/refresh") {
      refreshCalls += 1;
      return refreshResponse();
    }
    return jsonResponse({ code: 404, message: "not found" });
  }) as typeof fetch;

  try {
    // 未ログイン -> null・fetch なし
    eq("auth refresh: logged out returns null", await refreshLinkexAuthIfNeeded(), null);
    eq("auth refresh: logged out no fetch", refreshCalls, 0);
    eq("auth refresh: force logged out returns null", await forceRefreshLinkexAuth(), null);
    eq("auth refresh: force logged out no fetch", refreshCalls, 0);

    // 期限内 -> そのまま返す・fetch なし
    await saveLinkexAuth({
      token: FRESH_JWT,
      refreshToken: "refresh-old",
      uid: "uid-1",
      savedAtMs: 111,
    });
    ok("auth refresh: canRefresh true", canRefreshLinkexAuth());
    const active = await refreshLinkexAuthIfNeeded();
    eq("auth refresh: active token returned", active?.token, FRESH_JWT);
    eq("auth refresh: active does not fetch", refreshCalls, 0);

    // 期限切れ・refreshToken なし -> null・fetch なし
    await saveLinkexAuth({ token: EXPIRED_JWT, uid: "uid-1", savedAtMs: 111 });
    ok("auth refresh: canRefresh false without refreshToken", !canRefreshLinkexAuth());
    eq("auth refresh: expired without refreshToken returns null", await refreshLinkexAuthIfNeeded(), null);
    eq("auth refresh: expired without refreshToken no fetch", refreshCalls, 0);

    // 期限切れ + refreshToken -> 1回リフレッシュして保存
    await saveLinkexAuth({
      token: EXPIRED_JWT,
      refreshToken: "refresh-old",
      uid: "uid-1",
      savedAtMs: 111,
    });
    const refreshed = await refreshLinkexAuthIfNeeded({
      nowMs: () => Date.now() + 555,
    });
    eq("auth refresh: expired refreshes token", refreshed?.token, FRESH_JWT);
    eq("auth refresh: new refreshToken saved", refreshed?.refreshToken, "refresh-new");
    ok(
      "auth refresh: refreshTokenUpdatedAt set",
      typeof refreshed?.refreshTokenUpdatedAt === "number" &&
        refreshed.refreshTokenUpdatedAt > Date.now() - 5000,
    );
    eq("auth refresh: uid preserved", refreshed?.uid, "uid-1");
    eq("auth refresh: savedAtMs preserved", refreshed?.savedAtMs, 111);
    eq("auth refresh: memory cache updated", getCachedLinkexAuth()?.token, FRESH_JWT);
    eq("auth refresh: memory refreshToken updated", getCachedLinkexAuth()?.refreshToken, "refresh-new");
    eq("auth refresh: one fetch", refreshCalls, 1);

    // もう一度呼んでも期限内なので fetch しない
    await refreshLinkexAuthIfNeeded();
    eq("auth refresh: no repeat while valid", refreshCalls, 1);

    // 期限内でも forceRefreshLinkexAuth は強制更新する
    const forcedAt = Date.now() + 777;
    const forced = await forceRefreshLinkexAuth({ nowMs: () => forcedAt });
    eq("auth force refresh: updates token", forced?.token, FRESH_JWT);
    eq("auth force refresh: increments fetch", refreshCalls, 2);
    eq("auth force refresh: updatedAt", forced?.refreshTokenUpdatedAt, forcedAt);

    // 失敗時: LinkexRefreshError（ログイン期限切れの案内）・認証は消さない・秘密値なし
    await saveLinkexAuth({
      token: EXPIRED_JWT,
      refreshToken: "refresh-secret-value",
      uid: "uid-1",
    });
    refreshResponse = () =>
      jsonResponse({ code: 401, message: "refresh-secret-value expired" });
    let failure: unknown;
    try {
      await refreshLinkexAuthIfNeeded();
    } catch (error) {
      failure = error;
    }
    ok("auth refresh failure: LinkexRefreshError", failure instanceof LinkexRefreshError);
    eq("auth refresh failure: message", (failure as Error).message, LINKEX_REFRESH_FAILED_MESSAGE);
    eq(
      "auth refresh failure: exact message text",
      (failure as Error).message,
      "Linkexのログイン期限が切れました。設定画面から再ログインしてください。",
    );
    ok("auth refresh failure: no refresh token in message", !(failure as Error).message.includes("refresh-secret-value"));
    ok("auth refresh failure: no sign key in message", !(failure as Error).message.includes(DUMMY_KEY));
    eq("auth refresh failure: cached auth kept", getCachedLinkexAuth()?.refreshToken, "refresh-secret-value");

    // 失敗後の再呼び出しは再度試す（in-flight が残らない）
    const callsBefore = refreshCalls;
    await expectError(
      "auth refresh failure: retry works after failure settles",
      () => refreshLinkexAuthIfNeeded(),
      (error) => error instanceof LinkexRefreshError,
    );
    eq("auth refresh failure: retried", refreshCalls, callsBefore + 1);

    // 署名キー未設定: リフレッシュ失敗として握りつぶさず missing-key エラーを返す
    setEnvKey(undefined);
    await saveLinkexAuth({
      token: EXPIRED_JWT,
      refreshToken: "refresh-old",
      uid: "uid-1",
    });
    await expectError(
      "auth refresh: missing sign key error is preserved",
      () => refreshLinkexAuthIfNeeded(),
      (error) =>
        error instanceof LinkexSignKeyMissingError &&
        error.message === LINKEX_SIGN_KEY_MISSING_MESSAGE,
    );
    setEnvKey(DUMMY_KEY);

    // --- single-flight: 並列呼び出しは 1 回の fetch に合流 ---
    refreshResponse = () =>
      jsonResponse({
        code: 0,
        data: { access_token: FRESH_JWT_2, refresh_token: "refresh-shared" },
      });
    await saveLinkexAuth({
      token: EXPIRED_JWT,
      refreshToken: "refresh-old",
      uid: "uid-1",
    });
    const beforeSingle = refreshCalls;
    let releaseDelayed: () => void = () => {};
    let notifyStarted: () => void = () => {};
    const refreshStarted = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    const delayedFetch = globalThis.fetch;
    globalThis.fetch = (async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/auth/v1/token/refresh") {
        refreshCalls += 1;
        notifyStarted();
        await new Promise<void>((resolve) => {
          releaseDelayed = resolve;
        });
        return jsonResponse({
          code: 0,
          data: { access_token: FRESH_JWT_2, refresh_token: "refresh-shared" },
        });
      }
      return jsonResponse({ code: 404 });
    }) as typeof fetch;

    try {
      const p1 = refreshLinkexAuthIfNeeded();
      const p2 = refreshLinkexAuthIfNeeded();
      const p3 = forceRefreshLinkexAuth();
      // リフレッシュの fetch が始まる（=呼び出し3本が並ぶ）のを待ってから応答を返す
      await refreshStarted;
      await new Promise((resolve) => setTimeout(resolve, 5));
      eq("single-flight: only one fetch in flight", refreshCalls, beforeSingle + 1);
      releaseDelayed();
      const results = await Promise.all([p1, p2, p3]);
      eq("single-flight: only one refresh request", refreshCalls, beforeSingle + 1);
      ok(
        "single-flight: all callers receive refreshed token",
        results.every((entry) => entry?.token === FRESH_JWT_2),
      );
      eq(
        "single-flight: saved shared refresh token",
        getCachedLinkexAuth()?.refreshToken,
        "refresh-shared",
      );
    } finally {
      globalThis.fetch = delayedFetch;
    }

    // --- single-flight 完了後は期限内なので再リフレッシュしない ---
    const afterCalls = refreshCalls;
    const after = await refreshLinkexAuthIfNeeded();
    eq("single-flight: no further refresh after success", refreshCalls, afterCalls);
    eq("single-flight: cached fresh token returned", after?.token, FRESH_JWT_2);
  } finally {
    globalThis.fetch = originalFetch;
    await clearLinkexAuth();
  }
}

// ================================================================
// 7. resolveMediaSource: 自動リフレッシュ & 1回リトライ & 無限ループ防止
// ================================================================
{
  setEnvKey(DUMMY_KEY);
  await clearLinkexAuth();

  type Captured = { url: URL; headers: Record<string, string>; body?: string };

  async function withMockFetch<T>(
    handler: (url: URL, init: RequestInit | undefined, captured: Captured) => Promise<Response> | Response,
    run: (requests: Captured[]) => Promise<T>,
  ): Promise<T> {
    const original = globalThis.fetch;
    const requests: Captured[] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      );
      const captured: Captured = {
        url,
        headers: headersOf(init),
        body: typeof init?.body === "string" ? init.body : undefined,
      };
      requests.push(captured);
      return handler(url, init, captured);
    }) as typeof fetch;

    try {
      return await run(requests);
    } finally {
      globalThis.fetch = original;
    }
  }

  const refreshHandler =
    (accessToken: string, refreshToken: string) => (url: URL) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({
          code: 0,
          data: { access_token: accessToken, refresh_token: refreshToken },
        });
      }
      return jsonResponse({ code: 404, message: "not found" });
    };

  const fileGetUrl = (id: string) =>
    `https://file.getvideo.tools/pool/pub/x/${id}?uid=1&ip=1.2.3.4&auth_key=${id}`;

  // --- 1) 期限切れ -> 呼び出し前にリフレッシュし、新トークンで /file/get ---
  await saveLinkexAuth({
    token: EXPIRED_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
    savedAtMs: 111,
  });
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({
          code: 0,
          data: { access_token: FRESH_JWT, refresh_token: "refresh-new" },
        });
      }
      if (url.pathname === "/api/drive/v1/file/get") {
        return jsonResponse({
          code: 0,
          data: { file: { id: "v1", url: fileGetUrl("v1") } },
        });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      const url = await resolveMediaSource(LINKEX_SOURCE);
      eq("auto refresh: returns direct url", url, fileGetUrl("v1"));
      eq("auto refresh: refresh is called first", requests.length, 2);
      eq("auto refresh: first request is token/refresh", requests[0].url.pathname, "/api/auth/v1/token/refresh");
      eq("auto refresh: second request is file/get", requests[1].url.pathname, "/api/drive/v1/file/get");
      eq("auto refresh: refresh has no Authorization", "Authorization" in requests[0].headers, false);
      eq("auto refresh: refresh body", requests[0].body, JSON.stringify({ refresh_token: "refresh-old" }));
      eq(
        "auto refresh: file/get uses new access token",
        requests[1].headers.Authorization,
        `Bearer ${FRESH_JWT}`,
      );
      eq(
        "auto refresh: file/get is signed over query-included path",
        requests[1].headers["X-LinkInflu-Sign"],
        refSignedHeaders({
          method: "GET",
          path: `${requests[1].url.pathname}${requests[1].url.search}`,
          headers: requests[1].headers,
          ts: requests[1].headers["X-LinkInflu-Ts"],
          signKey: DUMMY_KEY,
        }).sign,
      );
      eq("auto refresh: saved new token", getCachedLinkexAuth()?.token, FRESH_JWT);
      eq("auto refresh: saved new refreshToken", getCachedLinkexAuth()?.refreshToken, "refresh-new");
      eq("auto refresh: uid preserved", getCachedLinkexAuth()?.uid, "uid-1");
      ok(
        "auto refresh: refreshTokenUpdatedAt recorded",
        typeof getCachedLinkexAuth()?.refreshTokenUpdatedAt === "number",
      );
    },
  );

  // --- 2) 期限内でも /file/get が空 url -> 1回強制リフレッシュして再試行 ---
  await saveLinkexAuth({
    token: FRESH_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
  });
  let fileCalls = 0;
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({
          code: 0,
          data: { access_token: FRESH_JWT_2, refresh_token: "refresh-new" },
        });
      }
      if (url.pathname === "/api/drive/v1/file/get") {
        fileCalls += 1;
        if (fileCalls === 1) {
          return jsonResponse({
            code: 0,
            data: { file: { id: "v1", type: "video", name: "v.mov", url: "" } },
          });
        }
        return jsonResponse({
          code: 0,
          data: { file: { id: "v1", url: fileGetUrl("v1") } },
        });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      const url = await resolveMediaSource(LINKEX_SOURCE);
      eq("empty url retry: resolves after retry", url, fileGetUrl("v1"));
      eq("empty url retry: token/refresh called once", requests.filter((r) => r.url.pathname === "/api/auth/v1/token/refresh").length, 1);
      eq("empty url retry: file/get called twice", fileCalls, 2);
      eq(
        "empty url retry: retry uses refreshed token",
        requests[requests.length - 1].headers.Authorization,
        `Bearer ${FRESH_JWT_2}`,
      );
    },
  );

  // --- 3) 認証エラー（JSON code 401）-> 1回強制リフレッシュして再試行 ---
  await saveLinkexAuth({
    token: FRESH_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
  });
  fileCalls = 0;
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({
          code: 0,
          data: { access_token: FRESH_JWT_2, refresh_token: "refresh-new" },
        });
      }
      if (url.pathname === "/api/drive/v1/file/get") {
        fileCalls += 1;
        if (fileCalls === 1) {
          return jsonResponse({ code: 401, message: "unauthorized" });
        }
        return jsonResponse({
          code: 0,
          data: { file: { id: "v1", url: fileGetUrl("v1") } },
        });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      const url = await resolveMediaSource(LINKEX_SOURCE);
      eq("401 retry: resolves after retry", url, fileGetUrl("v1"));
      eq("401 retry: one refresh", requests.filter((r) => r.url.pathname === "/api/auth/v1/token/refresh").length, 1);
      eq("401 retry: two file/get calls", fileCalls, 2);
    },
  );

  // --- 4) 認証エラー（HTTP 403）-> 1回強制リフレッシュして再試行 ---
  await saveLinkexAuth({
    token: FRESH_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
  });
  fileCalls = 0;
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({
          code: 0,
          data: { access_token: FRESH_JWT_2, refresh_token: "refresh-new" },
        });
      }
      if (url.pathname === "/api/drive/v1/file/get") {
        fileCalls += 1;
        if (fileCalls === 1) {
          return new Response("forbidden", { status: 403 });
        }
        return jsonResponse({
          code: 0,
          data: { file: { id: "v1", url: fileGetUrl("v1") } },
        });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      const url = await resolveMediaSource(LINKEX_SOURCE);
      eq("HTTP 403 retry: resolves after retry", url, fileGetUrl("v1"));
      eq("HTTP 403 retry: one refresh", requests.filter((r) => r.url.pathname === "/api/auth/v1/token/refresh").length, 1);
      eq("HTTP 403 retry: two file/get calls", fileCalls, 2);
    },
  );

  // --- 5) 無限ループ防止: ずっと空 url でも refresh 1回・file/get 2回で止まる ---
  await saveLinkexAuth({
    token: FRESH_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
  });
  fileCalls = 0;
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({
          code: 0,
          data: { access_token: FRESH_JWT_2, refresh_token: "refresh-new" },
        });
      }
      if (url.pathname === "/api/drive/v1/file/get") {
        fileCalls += 1;
        return jsonResponse({
          code: 0,
          data: { file: { id: "v1", type: "video", name: "v.mov", url: "" } },
        });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      let loopError: unknown;
      try {
        await resolveMediaSource(LINKEX_SOURCE);
      } catch (error) {
        loopError = error;
      }
      ok(
        "loop guard: throws LinkexEmptyUrlError",
        loopError instanceof LinkexEmptyUrlError && loopError instanceof LinkexApiError,
      );
      ok(
        "loop guard: error is Japanese empty-url message",
        (loopError as Error).message.includes("動画URLを取得できませんでした"),
      );
      eq("loop guard: file/get stops at 2 calls", fileCalls, 2);
      eq(
        "loop guard: refresh stops at 1 call",
        requests.filter((r) => r.url.pathname === "/api/auth/v1/token/refresh").length,
        1,
      );
    },
  );

  // --- 6) リトライ後の失敗はそのまま（追加リフレッシュしない） ---
  await saveLinkexAuth({
    token: FRESH_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
  });
  fileCalls = 0;
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({
          code: 0,
          data: { access_token: FRESH_JWT_2, refresh_token: "refresh-new" },
        });
      }
      if (url.pathname === "/api/drive/v1/file/get") {
        fileCalls += 1;
        return jsonResponse({ code: 401, message: "unauthorized" });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      await expectError(
        "401 persisting: still throws auth error",
        () => resolveMediaSource(LINKEX_SOURCE),
        (error) =>
          error instanceof LinkexApiError &&
          error.code === 401 &&
          error.message.includes("ログインが必要です"),
      );
      eq("401 persisting: file/get called twice", fileCalls, 2);
      eq(
        "401 persisting: refresh called once",
        requests.filter((r) => r.url.pathname === "/api/auth/v1/token/refresh").length,
        1,
      );
    },
  );

  // --- 7) 呼び出し前リフレッシュが失敗 -> ログイン期限切れメッセージで止まる ---
  await saveLinkexAuth({
    token: EXPIRED_JWT,
    refreshToken: "refresh-secret-value",
    uid: "uid-1",
  });
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({ code: 401, message: "refresh-secret-value expired" });
      }
      return jsonResponse({
        code: 0,
        data: { file: { id: "v1", url: fileGetUrl("v1") } },
      });
    },
    async (requests) => {
      let preError: unknown;
      try {
        await resolveMediaSource(LINKEX_SOURCE);
      } catch (error) {
        preError = error;
      }
      ok("pre-refresh failure: LinkexRefreshError", preError instanceof LinkexRefreshError);
      eq(
        "pre-refresh failure: exact login-expired message",
        (preError as Error).message,
        "Linkexのログイン期限が切れました。設定画面から再ログインしてください。",
      );
      ok("pre-refresh failure: no refresh token leak", !(preError as Error).message.includes("refresh-secret-value"));
      ok("pre-refresh failure: no sign key leak", !(preError as Error).message.includes(DUMMY_KEY));
      eq("pre-refresh failure: file/get not called", requests.length, 1);
    },
  );

  // --- 8) リトライ時の強制リフレッシュが失敗 -> ログイン期限切れメッセージ ---
  await saveLinkexAuth({
    token: FRESH_JWT,
    refreshToken: "refresh-secret-value",
    uid: "uid-1",
  });
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({ code: 401, message: "refresh-secret-value expired" });
      }
      return jsonResponse({
        code: 0,
        data: { file: { id: "v1", type: "video", name: "v.mov", url: "" } },
      });
    },
    async () => {
      await expectError(
        "force-refresh failure: LinkexRefreshError",
        () => resolveMediaSource(LINKEX_SOURCE),
        (error) =>
          error instanceof LinkexRefreshError &&
          error.message === LINKEX_REFRESH_FAILED_MESSAGE &&
          !error.message.includes("refresh-secret-value") &&
          !error.message.includes(DUMMY_KEY),
      );
    },
  );

  // --- 9) 未ログイン（refreshToken なし）: リフレッシュせず従来のエラー分岐 ---
  await clearLinkexAuth();
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/drive/v1/file/get") {
        return jsonResponse({
          code: 0,
          data: { file: { id: "v1", type: "video", name: "v.mov", url: "" } },
        });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      await expectError(
        "logged out empty url: asks to log in (no refresh attempt)",
        () => resolveMediaSource(LINKEX_SOURCE),
        (error) =>
          error instanceof LinkexEmptyUrlError &&
          error.message.includes("設定画面の「Linkex にログイン」からログインしてください"),
      );
      eq("logged out empty url: only file/get called", requests.length, 1);
      eq("logged out empty url: no refresh request", requests[0].url.pathname, "/api/drive/v1/file/get");
      eq("logged out empty url: no Authorization", "Authorization" in requests[0].headers, false);
    },
  );

  // --- 10) 期限内 + refreshToken あり + 成功 -> リフレッシュなしで1回だけ ---
  await saveLinkexAuth({
    token: FRESH_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
  });
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/drive/v1/file/get") {
        return jsonResponse({
          code: 0,
          data: { file: { id: "v1", url: fileGetUrl("v1") } },
        });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      const url = await resolveMediaSource(LINKEX_SOURCE);
      eq("active token: resolves", url, fileGetUrl("v1"));
      eq("active token: no refresh request", requests.length, 1);
      eq("active token: file/get signed", typeof requests[0].headers["X-LinkInflu-Sign"], "string");
    },
  );

  // --- 11) 並列の resolveMediaSource は single-flight で 1 回だけリフレッシュ ---
  await saveLinkexAuth({
    token: EXPIRED_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
  });
  let concurrentRefreshCalls = 0;
  await withMockFetch(
    async (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        concurrentRefreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return jsonResponse({
          code: 0,
          data: { access_token: FRESH_JWT_2, refresh_token: "refresh-new" },
        });
      }
      if (url.pathname === "/api/drive/v1/file/get") {
        return jsonResponse({
          code: 0,
          data: { file: { id: "v1", url: fileGetUrl("v1") } },
        });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      const [first, second] = await Promise.all([
        resolveMediaSource(LINKEX_SOURCE),
        resolveMediaSource(LINKEX_SOURCE),
      ]);
      eq("concurrent resolve: both resolve", [first, second], [fileGetUrl("v1"), fileGetUrl("v1")]);
      eq("concurrent resolve: single refresh call", concurrentRefreshCalls, 1);
      eq(
        "concurrent resolve: both file/get use new token",
        requests
          .filter((r) => r.url.pathname === "/api/drive/v1/file/get")
          .every((r) => r.headers.Authorization === `Bearer ${FRESH_JWT_2}`),
        true,
      );
    },
  );

  // --- 12) 1回の解決内でリフレッシュ済みなら追加の強制リフレッシュをしない ---
  await saveLinkexAuth({
    token: EXPIRED_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
  });
  fileCalls = 0;
  await withMockFetch(
    (url) => {
      if (url.pathname === "/api/auth/v1/token/refresh") {
        return jsonResponse({
          code: 0,
          data: { access_token: FRESH_JWT_2, refresh_token: "refresh-new" },
        });
      }
      if (url.pathname === "/api/drive/v1/file/get") {
        fileCalls += 1;
        return jsonResponse({
          code: 0,
          data: { file: { id: "v1", type: "video", name: "v.mov", url: "" } },
        });
      }
      return jsonResponse({ code: 404 });
    },
    async (requests) => {
      await expectError(
        "pre-refreshed then empty: does not force refresh again",
        () => resolveMediaSource(LINKEX_SOURCE),
        (error) => error instanceof LinkexEmptyUrlError,
      );
      eq(
        "pre-refreshed then empty: refresh called once",
        requests.filter((r) => r.url.pathname === "/api/auth/v1/token/refresh").length,
        1,
      );
      eq("pre-refreshed then empty: file/get called once", fileCalls, 1);
    },
  );

  // --- 13) 署名キー未設定: file/get は署名キー未設定エラー（リフレッシュでは隠れない） ---
  setEnvKey(undefined);
  await clearLinkexAuth();
  await saveLinkexAuth({
    token: FRESH_JWT,
    refreshToken: "refresh-old",
    uid: "uid-1",
  });
  await withMockFetch(
    () => jsonResponse({ code: 0, data: { file: { id: "v1", url: fileGetUrl("v1") } } }),
    async (requests) => {
      await expectError(
        "no sign key resolver: missing-key error",
        () => resolveMediaSource(LINKEX_SOURCE),
        (error) =>
          error instanceof LinkexSignKeyMissingError &&
          error.message === LINKEX_SIGN_KEY_MISSING_MESSAGE,
      );
      eq("no sign key resolver: no fetch", requests.length, 0);
    },
  );

  setEnvKey(DUMMY_KEY);
  await clearLinkexAuth();
}

// ================================================================
// 8. 秘密値がエラーメッセージ・ソースに出ないことの確認（ダミーキー）
// ================================================================
{
  setEnvKey(DUMMY_KEY);
  const missing = new LinkexSignKeyMissingError();
  ok("secret check: missing-key message has no key", !missing.message.includes(DUMMY_KEY));
  eq("secret check: missing-key message equals expected", missing.message, LINKEX_SIGN_KEY_MISSING_MESSAGE);

  const refreshFailure = new LinkexRefreshError();
  eq("secret check: refresh failure message", refreshFailure.message, LINKEX_REFRESH_FAILED_MESSAGE);
  ok("secret check: refresh failure message has no token", !refreshFailure.message.includes("Bearer"));
}

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} linkex-sign test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} linkex-sign checks passed`);
