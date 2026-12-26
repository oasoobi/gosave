/**
 * Verification script for Linkex support (client / extractor / adapter / engine direct mode).
 *
 * Run: bun src/engine/tests/linkex.ts
 */

import { AdapterRegistry } from "../registry";
import { ScraperEngine } from "../engine";
import {
  buildLinkexHeaders,
  createLinkexClient,
  LinkexApiError,
  LINKEX_BASE_URL,
} from "../clients/linkex";
import {
  extractLinkexShare,
  parseLinkexShareToken,
} from "../extractors/linkex";
import { createLinkexAdapter, linkexAdapter } from "../adapters/linkex";
import { allAdapters } from "../adapters";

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
  console.error(`FAIL ${name}`);
}

type RecordedRequest = { url: URL; init?: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function paged(
  list: unknown[],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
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
        ...overrides,
      },
    },
  };
}

function video(id: string, name: string, cover?: string) {
  return {
    id,
    type: "video",
    name,
    size: 10452969,
    cover:
      cover ??
      `https://file.getvideo.tools/pool/pub/x/${id}?x-oss-process=video/snapshot,t_30,w_300,m_fast`,
    created_at: 1798093168,
    updated_at: 1798093168,
    user_id: "996849283",
  };
}

function folder(id: string, name: string) {
  return { id, type: "folder", name };
}

// ---- buildLinkexHeaders ----
{
  const headers = buildLinkexHeaders();
  eq("headers: app", headers["X-LinkInflu-App"], "linkex");
  eq("headers: lang", headers["X-LinkInflu-App-Lang"], "ja");
  eq("headers: origin", headers.Origin, "https://www.linkex.io");
  eq("headers: referer", headers.Referer, "https://www.linkex.io/");
  eq("headers: no auth by default", "Authorization" in headers, false);
  eq("headers: no ts by default", "X-LinkInflu-Ts" in headers, false);
  eq("headers: no sign by default", "X-LinkInflu-Sign" in headers, false);

  const signed = buildLinkexHeaders(undefined, {
    authorization: "Bearer t",
    ts: "1798249178",
    sign: "abc",
  });
  eq("headers: auth override", signed.Authorization, "Bearer t");
  eq("headers: ts override", signed["X-LinkInflu-Ts"], "1798249178");
  eq("headers: sign override", signed["X-LinkInflu-Sign"], "abc");

  const extra = buildLinkexHeaders({ Accept: "application/json" });
  eq("headers: extra", extra.Accept, "application/json");
  eq("headers: extra keeps app", extra["X-LinkInflu-App"], "linkex");
}

// ---- parseLinkexShareToken ----
eq(
  "token: www share url",
  parseLinkexShareToken("https://www.linkex.io/f/abc123"),
  "abc123",
);
eq(
  "token: bare domain with trailing slash",
  parseLinkexShareToken("https://linkex.io/f/abc123/"),
  "abc123",
);
eq(
  "token: with query",
  parseLinkexShareToken("https://www.linkex.io/f/abc123?ref=share"),
  "abc123",
);
eq(
  "token: with hash",
  parseLinkexShareToken("https://linkex.io/f/tok_1-2#top"),
  "tok_1-2",
);
eq("token: URL object", parseLinkexShareToken(new URL("https://www.linkex.io/f/xyz")), "xyz");
eq("token: wrong path", parseLinkexShareToken("https://www.linkex.io/share/abc"), null);
eq("token: nested path", parseLinkexShareToken("https://www.linkex.io/f/abc/def"), null);
eq("token: empty token", parseLinkexShareToken("https://www.linkex.io/f/"), null);
eq("token: other host", parseLinkexShareToken("https://evil.example/f/abc"), null);
eq("token: prod host is not a share page", parseLinkexShareToken("https://prod.linkex.io/f/abc"), null);
eq("token: invalid string", parseLinkexShareToken("not a url"), null);

// ---- adapter matching / registration ----
ok("adapter: name", linkexAdapter.name === "linkex");
ok("adapter: hostname", linkexAdapter.hostname === "linkex.io");
ok("adapter: mode direct", linkexAdapter.mode === "direct");
ok(
  "adapter matches www linkex share",
  linkexAdapter.matches(new URL("https://www.linkex.io/f/abc123")),
);
ok(
  "adapter matches linkex share",
  linkexAdapter.matches(new URL("https://linkex.io/f/abc123/?x=1")),
);
ok(
  "adapter rejects non-share path",
  !linkexAdapter.matches(new URL("https://www.linkex.io/about")),
);
ok(
  "adapter rejects prod api host",
  !linkexAdapter.matches(new URL("https://prod.linkex.io/api/drive/v1/file/get")),
);
ok(
  "allAdapters includes linkex",
  allAdapters.some((adapter) => adapter.name === "linkex"),
);

// ---- client: errors ----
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

{
  const requested: RecordedRequest[] = [];
  const client = createLinkexClient({
    fetchImpl: async (input, init) => {
      requested.push({ url: new URL(String(input)), init });
      return jsonResponse({ code: 400002, message: "Header X-LinkInflu-App unspecified" });
    },
  });

  await expectLinkexError(
    "client: code 400002 is a Japanese error",
    () => client.getContent({ shareToken: "tok" }),
    (error) =>
      error.code === 400002 &&
      error.message.includes("400002") &&
      error.message.includes("取得できませんでした"),
  );
  eq("client: request host", requested[0]?.url.origin, LINKEX_BASE_URL);
  eq("client: request path", requested[0]?.url.pathname, "/api/drive/v1/share/get/content");
  const sentHeaders = requested[0]?.init?.headers as Record<string, string>;
  eq("client: sends X-LinkInflu-App", sentHeaders["X-LinkInflu-App"], "linkex");
  eq("client: sends lang", sentHeaders["X-LinkInflu-App-Lang"], "ja");
  eq("client: sends origin", sentHeaders.Origin, "https://www.linkex.io");

  const codeClient = createLinkexClient({
    fetchImpl: async () =>
      jsonResponse({ code: 12345, message: "server says something" }),
  });
  await expectLinkexError(
    "client: non-zero code error",
    () => codeClient.getFile({ shareToken: "tok", fileId: "f1" }),
    (error) =>
      error.code === 12345 &&
      error.message.includes("12345") &&
      error.message.includes("server says something"),
  );

  const httpClient = createLinkexClient({
    fetchImpl: async () => new Response("bad gateway", { status: 502 }),
  });
  await expectLinkexError(
    "client: HTTP error",
    () => httpClient.getContent({ shareToken: "tok" }),
    (error) => error.message.includes("HTTP 502") && error.code === undefined,
  );

  const badJsonClient = createLinkexClient({
    fetchImpl: async () => new Response("not json", { status: 200 }),
  });
  await expectLinkexError(
    "client: invalid JSON",
    () => badJsonClient.getContent({ shareToken: "tok" }),
    (error) => error.message.includes("正しい応答が返りませんでした"),
  );

  const invalidShapeClient = createLinkexClient({
    fetchImpl: async () => jsonResponse({ code: 0, message: "OK", data: {} }),
  });
  await expectLinkexError(
    "client: missing data.list",
    () => invalidShapeClient.getContent({ shareToken: "tok" }),
    (error) => error.message.includes("正しい応答が返りませんでした"),
  );

  const networkClient = createLinkexClient({
    fetchImpl: async () => {
      throw new Error("socket closed");
    },
  });
  await expectLinkexError(
    "client: network failure",
    () => networkClient.getContent({ shareToken: "tok" }),
    (error) => error.message.includes("ネットワーク接続"),
  );
}

// ---- client: getContent query params & resolveDirectUrl ----
{
  const requested: RecordedRequest[] = [];
  const client = createLinkexClient({
    auth: () => ({ authorization: "Bearer future-token", ts: "1", sign: "s" }),
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      requested.push({ url, init });

      if (url.pathname.endsWith("/share/get/content")) {
        return jsonResponse(paged([video("v1", "076452879183.mov")]));
      }
      if (url.pathname.endsWith("/file/get")) {
        const fileId = url.searchParams.get("file_id");
        if (fileId === "empty-url") {
          return jsonResponse({
            code: 0,
            message: "OK",
            data: { file: { id: fileId, type: "video", name: "x.mov", url: "" } },
          });
        }
        if (fileId === "no-file") {
          return jsonResponse({ code: 0, message: "OK", data: {} });
        }
        return jsonResponse({
          code: 0,
          message: "OK",
          data: {
            file: {
              id: fileId,
              type: "video",
              name: "076452879183.mov",
              url: `https://file.getvideo.tools/pool/pub/x/10452969?uid=1&ip=1.2.3.4&auth_key=1-abc-${fileId}`,
            },
          },
        });
      }
      return jsonResponse({ code: 404, message: "unknown endpoint" });
    },
  });

  const content = await client.getContent({
    shareToken: "share-token",
    parentId: "folder-1",
    page: 3,
    pageSize: 20,
    needParents: true,
  });
  eq("client: content list length", content.list.length, 1);

  const contentUrl = requested[0].url;
  eq("client: content query share_token", contentUrl.searchParams.get("share_token"), "share-token");
  eq("client: content query parent_id", contentUrl.searchParams.get("parent_id"), "folder-1");
  eq("client: content query page", contentUrl.searchParams.get("page"), "3");
  eq("client: content query page_size", contentUrl.searchParams.get("page_size"), "20");
  eq("client: content query need_parents", contentUrl.searchParams.get("need_parents"), "true");

  const contentHeaders = requested[0].init?.headers as Record<string, string>;
  eq("client: auth token attached", contentHeaders.Authorization, "Bearer future-token");
  eq("client: ts attached", contentHeaders["X-LinkInflu-Ts"], "1");
  eq("client: sign attached", contentHeaders["X-LinkInflu-Sign"], "s");

  const resolved = await client.resolveDirectUrl({ shareToken: "share-token", fileId: "file-1" });
  ok("client: direct url has auth_key", resolved.url.includes("auth_key=1-abc-file-1"));
  eq("client: file/get path", requested[1].url.pathname, "/api/drive/v1/file/get");
  eq("client: file/get file_id", requested[1].url.searchParams.get("file_id"), "file-1");
  eq("client: file/get share_token", requested[1].url.searchParams.get("share_token"), "share-token");

  const second = await client.resolveDirectUrl({ shareToken: "share-token", fileId: "file-2" });
  ok("client: resolve is fresh per call", second.url !== resolved.url);

  await expectLinkexError(
    "client: empty file url",
    () => client.resolveDirectUrl({ shareToken: "share-token", fileId: "empty-url" }),
    (error) => error.message.includes("動画URLを取得できませんでした"),
  );
  await expectLinkexError(
    "client: missing file object",
    () => client.resolveDirectUrl({ shareToken: "share-token", fileId: "no-file" }),
    (error) => error.message.includes("動画情報を取得できませんでした"),
  );
}

// ---- extractor: recursive flatten + pagination + cycles ----
{
  const requestsByKey = new Map<string, number>();
  const recorded: URL[] = [];

  const client = createLinkexClient({
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      recorded.push(url);
      const parent = url.searchParams.get("parent_id") ?? "root";
      const page = Number(url.searchParams.get("page") ?? "1");
      const key = `${parent}#${page}`;
      requestsByKey.set(key, (requestsByKey.get(key) ?? 0) + 1);

      if (parent === "root" && page === 1) {
        return jsonResponse(
          paged(
            [video("v1", "076452879183.mov"), { id: "img1", type: "image", name: "p.jpg" }, folder("fA", "Test")],
            { page: 1, has_next: true, total_pages: 2, total_count: 4 },
          ),
        );
      }
      if (parent === "root" && page === 2) {
        return jsonResponse(paged([video("v2", "second.mp4")]));
      }
      if (parent === "fA") {
        return jsonResponse(
          paged([
            folder("fB", "Sub"),
            video("v3", "clip.mov"),
            folder("fA", "Test"), // 自分自身への循環
          ]),
        );
      }
      if (parent === "fB") {
        return jsonResponse(paged([video("v4", "deep.mp4"), folder("fA", "Test")]));
      }
      return jsonResponse(paged([]));
    },
  });

  const url = new URL("https://www.linkex.io/f/share-token-1?ref=test");
  const items = await extractLinkexShare(url, client);

  eq("extract: item count", items.length, 4);
  eq(
    "extract: titles keep folder path",
    items.map((item) => item.title),
    ["076452879183.mov", "second.mp4", "Test / clip.mov", "Test / Sub / deep.mp4"],
  );
  eq(
    "extract: pageUrl is the share page",
    items.every((item) => item.pageUrl === url.toString()),
    true,
  );
  eq(
    "extract: mediaUrl is not set (no direct url persisted)",
    items.every((item) => item.mediaUrl === undefined),
    true,
  );
  eq(
    "extract: mediaSource holds shareToken and fileId only",
    items.map((item) => item.mediaSource),
    [
      { provider: "linkex", shareToken: "share-token-1", fileId: "v1" },
      { provider: "linkex", shareToken: "share-token-1", fileId: "v2" },
      { provider: "linkex", shareToken: "share-token-1", fileId: "v3" },
      { provider: "linkex", shareToken: "share-token-1", fileId: "v4" },
    ],
  );
  eq(
    "extract: cover becomes image",
    items[0].image,
    "https://file.getvideo.tools/pool/pub/x/v1?x-oss-process=video/snapshot,t_30,w_300,m_fast",
  );
  eq(
    "extract: non-video type is skipped safely",
    items.some((item) => item.id === "img1"),
    false,
  );
  eq(
    "extract: /file/get is never called during extraction",
    recorded.some((request) => request.pathname.includes("/file/get")),
    false,
  );
  eq(
    "extract: /file/get URL not fetched at all",
    recorded.every((request) => request.pathname.startsWith("/api/drive/v1/share/get/content")),
    true,
  );
  eq(
    "extract: root page 1 query",
    {
      share: recorded[0].searchParams.get("share_token"),
      page: recorded[0].searchParams.get("page"),
      size: recorded[0].searchParams.get("page_size"),
      parent: recorded[0].searchParams.get("parent_id"),
    },
    { share: "share-token-1", page: "1", size: "20", parent: null },
  );
  eq(
    "extract: root page 2 requested for pagination",
    recorded.some((request) => !request.searchParams.get("parent_id") && request.searchParams.get("page") === "2"),
    true,
  );
  eq(
    "extract: folder fA requested exactly once (cycle guard)",
    recorded.filter((request) => request.searchParams.get("parent_id") === "fA").length,
    1,
  );
  eq(
    "extract: folder fB requested exactly once (cycle guard)",
    recorded.filter((request) => request.searchParams.get("parent_id") === "fB").length,
    1,
  );
}

// ---- extractor: limits stop runaway responses ----
{
  let calls = 0;
  const endless = createLinkexClient({
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(
        paged([video("again", "loop.mp4")], {
          page: calls,
          has_next: true,
          total_pages: 999,
        }),
      );
    },
  });
  const items = await extractLinkexShare(
    new URL("https://linkex.io/f/token-endless"),
    endless,
    { maxPages: 4 },
  );
  eq("limit: maxPages stops requests", calls, 4);
  eq("limit: duplicate file id is returned once", items.length, 1);
}

{
  let calls = 0;
  const many = createLinkexClient({
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(
        paged(
          Array.from({ length: 5 }, (_, i) => video(`m${calls}-${i}`, `${i}.mp4`)),
          { has_next: true },
        ),
      );
    },
  });
  const items = await extractLinkexShare(
    new URL("https://linkex.io/f/token-many"),
    many,
    { maxItems: 3 },
  );
  eq("limit: maxItems stops adding", items.length, 3);
  eq("limit: maxItems stops paging", calls, 1);
}

{
  const parentsRequested: string[] = [];
  const depthClient = createLinkexClient({
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      const parent = url.searchParams.get("parent_id") ?? "root";
      parentsRequested.push(parent);
      if (parent === "root") return jsonResponse(paged([folder("f1", "L1")]));
      if (parent === "f1") return jsonResponse(paged([folder("f2", "L2"), video("d1", "one.mov")]));
      if (parent === "f2") return jsonResponse(paged([folder("f3", "L3"), video("d2", "two.mov")]));
      return jsonResponse(paged([video("d3", "three.mov")]));
    },
  });
  const items = await extractLinkexShare(
    new URL("https://linkex.io/f/token-depth"),
    depthClient,
    { maxDepth: 1 },
  );
  eq("limit: maxDepth items", items.map((item) => item.id), ["d1"]);
  eq("limit: maxDepth stops deeper folder", parentsRequested.includes("f2"), false);
}

{
  const parentsRequested: string[] = [];
  const foldersClient = createLinkexClient({
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      const parent = url.searchParams.get("parent_id") ?? "root";
      parentsRequested.push(parent);
      if (parent === "root") {
        return jsonResponse(paged([folder("f1", "A"), folder("f2", "B"), folder("f3", "C")]));
      }
      return jsonResponse(paged([video(`in-${parent}`, "v.mov")]));
    },
  });
  const items = await extractLinkexShare(
    new URL("https://linkex.io/f/token-folders"),
    foldersClient,
    { maxFolders: 2 },
  );
  eq("limit: maxFolders only first two folders", items.map((item) => item.id), ["in-f1", "in-f2"]);
  eq("limit: maxFolders skips third folder request", parentsRequested.includes("f3"), false);
}

// ---- engine: mode "direct" skips the page HTML fetch ----
{
  const requested: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    requested.push(url.toString());
    if (url.hostname === "www.linkex.io" || url.hostname === "linkex.io") {
      return new Response("<html>should not be fetched</html>", { status: 200 });
    }
    if (url.pathname.endsWith("/share/get/content")) {
      return jsonResponse(paged([video("ev1", "direct.mov")]));
    }
    return jsonResponse({ code: 0, message: "OK", data: {} });
  }) as typeof fetch;

  try {
    const registry = new AdapterRegistry();
    registry.register(createLinkexAdapter());
    const engine = new ScraperEngine({ registry });
    const result = await engine.scrape("https://www.linkex.io/f/direct-token");

    eq("engine: adapter id", result.adapterId, "linkex");
    eq("engine: items", result.items.length, 1);
    eq("engine: item id", result.items[0].id, "ev1");
    eq("engine: item has mediaSource", result.items[0].mediaSource?.provider, "linkex");
    eq(
      "engine: page HTML is never fetched",
      requested.every((u) => !u.includes("www.linkex.io") && !u.startsWith("https://linkex.io")),
      true,
    );
    eq("engine: API is requested", requested.length, 1);
    ok("engine: API host is prod.linkex.io", requested[0].startsWith("https://prod.linkex.io/"));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} linkex test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} linkex checks passed`);
