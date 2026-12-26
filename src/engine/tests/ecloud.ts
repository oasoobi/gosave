/**
 * Verification script for Ecloud share-link support
 * (client / resource parser / extractor / adapter / lazy mediaSource wiring).
 *
 * Run: bun src/engine/tests/ecloud.ts
 */

import { AdapterRegistry } from "../registry";
import { ScraperEngine } from "../engine";
import {
  createEcloudClient,
  EcloudApiError,
  EcloudEmptyUrlError,
  EcloudNotFoundError,
  ECLOUD_BASE_URL,
  ECLOUD_PACKAGE_NAME,
  parseEcloudLandingPage,
  parseEcloudResource,
} from "../clients/ecloud";
import {
  extractEcloudShare,
  isEcloudHost,
  parseEcloudShareCode,
} from "../extractors/ecloud";
import { createEcloudAdapter, ecloudAdapter } from "../adapters/ecloud";
import { ADAPTER_KINDS, createAdapterByKind } from "../adapters/ad-hoc";
import { allAdapters, registerAllAdapters } from "../adapters";
import type { Fetcher } from "../fetcher";
import type { MediaSource, ScrapedItem } from "../types";
import {
  getMediaIdentity,
  getMediaSourceKey,
  getPlaybackItemKey,
  hasResolvableMedia,
  isUsableMediaSource,
} from "../../lib/media-source-rules";
import { resolveItemMedia, resolveMediaSource } from "../../lib/media-resolver";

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

async function expectError(
  name: string,
  run: () => Promise<unknown>,
  check: (error: unknown) => boolean,
): Promise<void> {
  try {
    await run();
    failures.push(`${name}: error expected`);
    console.error(`FAIL ${name}: error expected`);
  } catch (error) {
    if (check(error)) {
      passed++;
      return;
    }
    failures.push(`${name}: unexpected error ${String(error)}`);
    console.error(`FAIL ${name}: unexpected error`, error);
  }
}

const LOGIN_PATH = "/app-api/member/auth/app_tourist_login";
const INFO_PATH = "/app-api/flow/land-page/info_by_links";
const PAGE_PATH = "/app-api/flow/land-page/list_by_links_page";

type CapturedCall = {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: string | null;
};

type MockResponse = { status?: number; body?: unknown; rawBody?: string };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createMockEcloud(
  handler: (call: CapturedCall, index: number) => MockResponse | Promise<MockResponse>,
  options: {
    deviceCode?: string;
    uniqueId?: string;
    now?: () => number;
  } = {},
) {
  const calls: CapturedCall[] = [];
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const urlString =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const url = new URL(urlString);
    const headers: Record<string, string> = {};
    const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
    for (const [key, value] of Object.entries(rawHeaders)) {
      headers[key] = String(value);
    }
    const call: CapturedCall = {
      url,
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? init.body : null,
    };
    calls.push(call);
    const result = await handler(call, calls.length - 1);
    if (result.rawBody !== undefined) {
      return new Response(result.rawBody, { status: result.status ?? 200 });
    }
    return jsonResponse(result.body, result.status ?? 200);
  }) as typeof fetch;

  const client = createEcloudClient({
    fetchImpl,
    deviceCode: options.deviceCode ?? "device-test",
    uniqueId: options.uniqueId ?? "",
    now: options.now,
  });

  return { client, calls };
}

function loginOk(
  token: string,
  expiresTime: number = Date.now() + 3 * 24 * 60 * 60 * 1000,
  userId: number | string = 1002345,
): MockResponse {
  return {
    status: 200,
    body: {
      code: 0,
      msg: "",
      data: {
        userId,
        accessToken: token,
        refreshToken: "refresh-unused",
        expiresTime,
        openid: null,
        domainId: "1",
        shortLink: null,
        distributorAuthentication: null,
      },
    },
  };
}

function infoOk(data: unknown): MockResponse {
  return { status: 200, body: { code: 0, msg: "", data } };
}

function pageOk(list: unknown[], total?: number | string | null): MockResponse {
  return {
    status: 200,
    body: {
      code: 0,
      msg: "",
      data: total === undefined ? { list } : { list, total },
    },
  };
}

function videoResource(overrides: Record<string, unknown> = {}) {
  return {
    netDiskInfo: {
      id: 101,
      isFolder: false,
      name: "動画.mp4",
      landingPage: "AbC123",
      mimeType: "video/mp4",
      fileSize: 1048576,
      m3u8Url: "https://cdn.ecloud.website/v/AbC123/index.m3u8",
      fileUrl: "https://cdn.ecloud.website/v/AbC123/source.mp4",
      coverImage: "https://cdn.ecloud.website/cover.jpg",
      ...overrides,
    },
    folderName: "共有フォルダ",
    extraInfo: { externalLinks: "AbC123", channelName: "チャンネル" },
  };
}

// ---------------------------------------------------------------
// 1. host / share code parsing
// ---------------------------------------------------------------
eq("host: bare", isEcloudHost("ecloud.website"), true);
eq("host: www", isEcloudHost("www.ecloud.website"), true);
eq("host: api subdomain", isEcloudHost("rnzxsw.ecloud.website"), true);
eq("host: upper case", isEcloudHost("WWW.ECLOUD.WEBSITE"), true);
eq("host: lookalike", isEcloudHost("ecloud.website.evil.example"), false);
eq("host: suffix only", isEcloudHost("notecloud.website"), false);
eq("host: other", isEcloudHost("example.com"), false);

eq(
  "code: /s/<code>",
  parseEcloudShareCode("https://www.ecloud.website/s/AbC123"),
  "AbC123",
);
eq(
  "code: bare root path <code>",
  parseEcloudShareCode("https://ecloud.website/AbC123"),
  "AbC123",
);
eq(
  "code: trailing slash",
  parseEcloudShareCode("https://www.ecloud.website/s/AbC123/"),
  "AbC123",
);
eq(
  "code: query and hash",
  parseEcloudShareCode("https://www.ecloud.website/s/AbC123?ref=share#top"),
  "AbC123",
);
eq(
  "code: api subdomain path",
  parseEcloudShareCode("https://rnzxsw.ecloud.website/AbC123"),
  "AbC123",
);
eq(
  "code: URL object",
  parseEcloudShareCode(new URL("https://www.ecloud.website/d/xYz_9-1")),
  "xYz_9-1",
);
eq(
  "code: percent-encoded segment",
  parseEcloudShareCode("https://www.ecloud.website/s/AbC%31%32%33"),
  "AbC123",
);
eq(
  "code: nested ?url= share link",
  parseEcloudShareCode(
    "https://www.ecloud.website/?url=https%3A%2F%2Fwww.ecloud.website%2Fs%2FAbC123",
  ),
  "AbC123",
);
eq(
  "code: nested ?url= 7-char segment drops first char (Glamo incomingLinkID)",
  parseEcloudShareCode(
    "https://www.ecloud.website/?url=https%3A%2F%2Fwww.ecloud.website%2Fs%2FsAbC123",
  ),
  "AbC123",
);
eq(
  "code: nested ?url= with its own query",
  parseEcloudShareCode(
    "https://www.ecloud.website/redirect?url=https%3A%2F%2Fwww.ecloud.website%2FA1b2C3%3Ffrom%3Dapp",
  ),
  "A1b2C3",
);
eq(
  "code: other host is rejected",
  parseEcloudShareCode("https://evil.example/s/AbC123"),
  null,
);
eq(
  "code: lookalike host is rejected",
  parseEcloudShareCode("https://ecloud.website.evil.example/s/AbC123"),
  null,
);
eq(
  "code: site root has no code",
  parseEcloudShareCode("https://www.ecloud.website/"),
  null,
);
eq(
  "code: privacy page is rejected",
  parseEcloudShareCode("https://www.ecloud.website/privacy.html"),
  null,
);
eq(
  "code: video file URL is rejected",
  parseEcloudShareCode("https://www.ecloud.website/v/clip.mp4"),
  null,
);
eq(
  "code: dots are rejected",
  parseEcloudShareCode("https://www.ecloud.website/share/Ab.C123"),
  null,
);
eq(
  "code: too long is rejected",
  parseEcloudShareCode(`https://www.ecloud.website/s/${"A".repeat(65)}`),
  null,
);
eq(
  "code: custom app scheme is not a share URL",
  parseEcloudShareCode("ecloud://open?url=https%3A%2F%2Fwww.ecloud.website%2Fs%2FAbC123"),
  null,
);
eq("code: invalid string", parseEcloudShareCode("not a url"), null);

// ---------------------------------------------------------------
// 2. adapter definition / matches / registration
// ---------------------------------------------------------------
eq("adapter: hostname", ecloudAdapter.hostname, "ecloud.website");
eq("adapter: name", ecloudAdapter.name, "ecloud");
eq("adapter: mode", ecloudAdapter.mode, "direct");
eq("adapter: no extra headers", ecloudAdapter.headers, undefined);
eq(
  "adapter: resolveDownloadUrl passes destination",
  ecloudAdapter.resolveDownloadUrl("https://cdn.example/x.m3u8"),
  "https://cdn.example/x.m3u8",
);

eq(
  "matches: www /s/<code>",
  ecloudAdapter.matches(new URL("https://www.ecloud.website/s/AbC123")),
  true,
);
eq(
  "matches: bare host <code>",
  ecloudAdapter.matches(new URL("https://ecloud.website/AbC123")),
  true,
);
eq(
  "matches: api subdomain <code>",
  ecloudAdapter.matches(new URL("https://rnzxsw.ecloud.website/AbC123")),
  true,
);
eq(
  "matches: root",
  ecloudAdapter.matches(new URL("https://www.ecloud.website/")),
  false,
);
eq(
  "matches: privacy page",
  ecloudAdapter.matches(new URL("https://www.ecloud.website/privacy.html")),
  false,
);
eq(
  "matches: other host",
  ecloudAdapter.matches(new URL("https://example.com/s/AbC123")),
  false,
);

{
  ok("registry: ecloud adapter is in allAdapters", allAdapters.includes(ecloudAdapter));
  const registry = new AdapterRegistry();
  registerAllAdapters(registry);
  eq(
    "registry: resolves ecloud share URL",
    registry.resolve(new URL("https://www.ecloud.website/AbC123"))?.name,
    "ecloud",
  );
  eq(
    "registry: hostnames stay unique",
    new Set(allAdapters.map((a) => a.hostname)).size,
    allAdapters.length,
  );
  eq("registry: base URL constant", ECLOUD_BASE_URL, "https://rnzxsw.ecloud.website");
  eq(
    "registry: package name constant",
    ECLOUD_PACKAGE_NAME,
    "website.ecloudapp.drivefiles",
  );
}

// ---------------------------------------------------------------
// 3. resource parser
// ---------------------------------------------------------------
{
  const parsed = parseEcloudResource(videoResource(), { requestedId: "AbC123" });
  ok("parser: wrapped single video", parsed !== null);
  eq("parser: wrapped id falls back to landingPage", parsed?.id, "AbC123");
  eq("parser: wrapped linkId", parsed?.linkId, "AbC123");
  eq("parser: wrapped video kind", parsed?.mediaKind, "video");
  eq("parser: wrapped cover", parsed?.coverUrl, "https://cdn.ecloud.website/cover.jpg");
  eq("parser: wrapped bytes from number", parsed?.byteSize, 1048576);
  eq("parser: wrapped title", parsed?.title, "動画.mp4");
  eq("parser: wrapped folder flag", parsed?.isFolder, false);

  const flat = parseEcloudResource({
    id: 202,
    isFolder: false,
    name: "flat.mov",
    landingPage: "FLT001",
    mimeType: "video/quicktime",
    fileSize: "2048",
    fileUrl: "https://cdn.ecloud.website/flat.mov",
    coverImage: "javascript:alert(1)",
    shortCover: "https://cdn.ecloud.website/flat.jpg",
  });
  ok("parser: flat resource", flat !== null);
  eq("parser: flat id stringified", flat?.id, "202");
  eq("parser: flat linkId", flat?.linkId, "FLT001");
  eq("parser: flat size from string", flat?.byteSize, 2048);
  eq("parser: unsafe cover is skipped", flat?.coverUrl, "https://cdn.ecloud.website/flat.jpg");
  eq("parser: flat fileUrl", flat?.fileUrl, "https://cdn.ecloud.website/flat.mov");
  eq(
    "parser: flat m3u8 missing",
    flat?.m3u8Url,
    undefined,
  );

  const folder = parseEcloudResource({
    netDiskInfo: { id: 1, isFolder: true, name: "ROOT", landingPage: "ROOT01" },
    folderName: "旅行まとめ",
    extraInfo: { channelName: "旅チャンネル", externalLinks: "ROOT01" },
  });
  eq("parser: folder flag", folder?.isFolder, true);
  eq("parser: folder ROOT name uses folderName", folder?.title, "旅行まとめ");
  eq("parser: folder id uses landingPage", folder?.id, "ROOT01");
  eq("parser: folder linkId", folder?.linkId, "ROOT01");

  const image = parseEcloudResource({
    id: "i1",
    isFolder: false,
    name: "photo.jpg",
    mimeType: "image/jpeg",
  });
  eq("parser: image kind", image?.mediaKind, "image");

  const octetVideo = parseEcloudResource({
    id: "v1",
    isFolder: false,
    name: "clip.mov",
    mimeType: "application/octet-stream",
  });
  eq("parser: octet-stream + movie extension is video", octetVideo?.mediaKind, "video");

  const streamOnly = parseEcloudResource({
    id: "v2",
    isFolder: false,
    name: "stream",
    mimeType: "",
    m3u8Url: "https://cdn.ecloud.website/v2.m3u8",
  });
  eq("parser: m3u8 stream is video", streamOnly?.mediaKind, "video");

  const pdf = parseEcloudResource({
    id: "d1",
    isFolder: false,
    name: "doc.pdf",
    mimeType: "application/pdf",
  });
  eq("parser: pdf is not media", pdf?.mediaKind, undefined);

  eq("parser: missing isFolder is invalid", parseEcloudResource({ id: "x" }), null);
  eq("parser: non-object", parseEcloudResource("nope"), null);
  eq("parser: array", parseEcloudResource([]), null);

  const wrappedInfo = parseEcloudResource({
    info: {
      netDiskInfo: {
        id: 5,
        isFolder: false,
        name: "info-wrapped.mp4",
        landingPage: "INF001",
        mimeType: "video/mp4",
      },
    },
  });
  ok("parser: data wrapped in info", wrappedInfo !== null);
  eq("parser: info-wrapped linkId", wrappedInfo?.linkId, "INF001");

  const requestedOnly = parseEcloudResource(
    { id: 7, isFolder: false, name: "no-landing.mp4", mimeType: "video/mp4" },
    { requestedId: "REQ001" },
  );
  eq("parser: requestedId fills id when wrapped", requestedOnly?.id, "REQ001");
  eq("parser: requestedId fills linkId", requestedOnly?.linkId, "REQ001");

  const urlLanding = parseEcloudResource({
    netDiskInfo: {
      id: 8,
      isFolder: false,
      name: "url-landing.mp4",
      landingPage: "https://www.ecloud.website/s/URL123",
      mimeType: "video/mp4",
    },
  });
  eq("parser: landingPage URL is normalized to the share code", urlLanding?.linkId, "URL123");

  const relativeLanding = parseEcloudResource({
    id: 9,
    isFolder: false,
    name: "rel.mp4",
    landingPage: "/s/REL123?from=app",
    mimeType: "video/mp4",
  });
  eq("parser: relative landingPage normalized", relativeLanding?.linkId, "REL123");
}

// ---------------------------------------------------------------
// 4. landing page parser
// ---------------------------------------------------------------
{
  const page = parseEcloudLandingPage({
    list: [
      { id: "a", isFolder: false, name: "a.mp4", landingPage: "A1", mimeType: "video/mp4" },
      { isFolder: "missing" },
      { netDiskInfo: { id: "b", isFolder: true, name: "B", landingPage: "B1" } },
    ],
    total: "5",
  });
  ok("page parser: valid page", page !== null);
  eq("page parser: skips invalid entries", page?.list.length, 2);
  eq("page parser: numeric-string total", page?.total, 5);
  eq("page parser: folder entry", page?.list[1]?.isFolder, true);

  const noTotal = parseEcloudLandingPage({ list: [] });
  eq("page parser: empty list", noTotal?.list, []);
  eq("page parser: missing total", noTotal?.total, undefined);
  eq("page parser: missing list is invalid", parseEcloudLandingPage({ total: 1 }), null);
  eq("page parser: non-object", parseEcloudLandingPage(null), null);

  const nested = parseEcloudLandingPage({
    info: { list: [{ id: "x", isFolder: false, name: "x.mp4", mimeType: "video/mp4" }], total: 1 },
  });
  eq("page parser: tolerates info wrapper", nested?.list.length, 1);
}

// ---------------------------------------------------------------
// 5. guest login + single-file share extraction through engine
// ---------------------------------------------------------------
{
  const now = 1_800_000_000_000;
  let infoCalls = 0;
  const { client, calls } = createMockEcloud(
    (call) => {
      if (call.url.pathname === LOGIN_PATH) {
        return loginOk("token-a", now + 3 * 24 * 60 * 60 * 1000);
      }
      if (call.url.pathname === INFO_PATH) {
        infoCalls += 1;
        return infoOk(
          videoResource({
            name: "旅行の動画.MOV",
            m3u8Url: "https://cdn.ecloud.website/v/AbC123/index.m3u8",
            fileUrl: "https://cdn.ecloud.website/v/AbC123/source.mov",
            originUrl: "https://cdn.ecloud.website/origin/AbC123",
          }),
        );
      }
      return { status: 404, body: { code: 404, msg: "not found" } };
    },
    { deviceCode: "device-xyz", now: () => now },
  );

  const registry = new AdapterRegistry();
  registry.register(createEcloudAdapter({ client }));
  const engine = new ScraperEngine({ registry });
  const shareUrl = "https://www.ecloud.website/s/AbC123";
  const result = await engine.scrape(shareUrl);

  eq("engine: adapter id", result.adapterId, "ecloud");
  eq("engine: single item", result.items.length, 1);
  const item = result.items[0];
  eq("engine: item id", item.id, "AbC123");
  eq("engine: item title", item.title, "旅行の動画.MOV");
  eq("engine: item pageUrl", item.pageUrl, shareUrl);
  eq("engine: item cover", item.image, "https://cdn.ecloud.website/cover.jpg");
  eq("engine: item uses mediaSource", item.mediaSource, {
    provider: "ecloud",
    linkId: "AbC123",
  });
  eq("engine: item does not persist direct url", item.mediaUrl, undefined);
  eq("engine: root item has no folderPath", item.folderPath, undefined);

  eq("calls: only login + info (direct mode)", calls.length, 2);
  const loginCall = calls[0];
  eq("login: method", loginCall.method, "POST");
  eq("login: path", loginCall.url.pathname, LOGIN_PATH);
  eq("login: host", loginCall.url.origin, "https://rnzxsw.ecloud.website");
  eq("login: content-type", loginCall.headers["Content-Type"], "application/json");
  eq("login: accept", loginCall.headers.Accept, "application/json, text/plain, */*");
  eq("login: no Authorization", "Authorization" in loginCall.headers, false);
  eq("login: body", JSON.parse(loginCall.body ?? "{}"), {
    deviceCode: "device-xyz",
    source: "website.ecloudapp.drivefiles",
    uniqueId: "",
  });

  const infoCall = calls[1];
  eq("info: method", infoCall.method, "GET");
  eq("info: query externalLinks", infoCall.url.searchParams.get("externalLinks"), "AbC123");
  eq("info: query password is empty", infoCall.url.searchParams.get("password"), "");
  eq(
    "info: query packageName",
    infoCall.url.searchParams.get("packageName"),
    "website.ecloudapp.drivefiles",
  );
  eq("info: Authorization bearer", infoCall.headers.Authorization, "Bearer token-a");
  eq("info: host", infoCall.url.origin, "https://rnzxsw.ecloud.website");
  eq("info: called once", infoCalls, 1);
}

// ---------------------------------------------------------------
// 6. login caching, concurrency and expiry refresh
// ---------------------------------------------------------------
{
  let nowMs = 1_800_000_000_000;
  let loginCount = 0;
  let tokenSeq = 0;
  const issuedExpiry: number[] = [];
  const { client, calls } = createMockEcloud(
    (call) => {
      if (call.url.pathname === LOGIN_PATH) {
        loginCount += 1;
        tokenSeq += 1;
        const expiry = nowMs + 3_600_000;
        issuedExpiry.push(expiry);
        return loginOk(`token-${tokenSeq}`, expiry);
      }
      return infoOk(videoResource());
    },
    { now: () => nowMs },
  );

  const [a, b, c] = await Promise.all([
    client.getLandingInfo("AbC123"),
    client.getLandingInfo("AbC123"),
    client.getLandingInfo("AbC123"),
  ]);
  ok("cache: concurrent calls all resolve", a !== null && b !== null && c !== null);
  eq("cache: concurrent guest login is shared", loginCount, 1);
  eq(
    "cache: every info call uses the cached token",
    calls.filter((c) => c.url.pathname === INFO_PATH).map((c) => c.headers.Authorization),
    ["Bearer token-1", "Bearer token-1", "Bearer token-1"],
  );

  await client.getLandingInfo("AbC123");
  eq("cache: later call reuses the session", loginCount, 1);

  // 期限の 60 秒前に入ったら再ログインする
  nowMs = issuedExpiry[0] - 30_000;
  await client.getLandingInfo("AbC123");
  eq("cache: near-expiry refreshes login", loginCount, 2);
  eq(
    "cache: refreshed call uses new token",
    calls[calls.length - 1]?.headers.Authorization,
    "Bearer token-2",
  );

  // 期限を過ぎたら再ログインする
  nowMs = issuedExpiry[1] + 1;
  await client.getLandingInfo("AbC123");
  eq("cache: expired token logs in again", loginCount, 3);
  eq(
    "cache: expired refresh uses third token",
    calls[calls.length - 1]?.headers.Authorization,
    "Bearer token-3",
  );
}

// ---------------------------------------------------------------
// 7. 401 handling (HTTP 401 / envelope code 401 / repeated 401)
// ---------------------------------------------------------------
{
  // HTTP 401 on the first info call → re-login → retry succeeds
  let loginCount = 0;
  let infoCount = 0;
  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) {
      loginCount += 1;
      return loginOk(`token-${loginCount}`);
    }
    infoCount += 1;
    if (infoCount === 1) return { status: 401, body: { code: 401, msg: "unauthorized" } };
    return infoOk(videoResource());
  });

  const resource = await client.getLandingInfo("AbC123");
  ok("401: retry after re-login succeeds", resource !== null);
  eq("401: logged in twice", loginCount, 2);
  eq("401: info called twice", infoCount, 2);
  eq(
    "401: retry used the new token",
    calls.filter((c) => c.url.pathname === INFO_PATH).map((c) => c.headers.Authorization),
    ["Bearer token-1", "Bearer token-2"],
  );
}

{
  // Envelope code 401 with HTTP 200 → re-login → retry succeeds
  let loginCount = 0;
  let infoCount = 0;
  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) {
      loginCount += 1;
      return loginOk(`token-${loginCount}`);
    }
    infoCount += 1;
    if (infoCount === 1) return { status: 200, body: { code: 401, msg: "expired", data: null } };
    return infoOk(videoResource());
  });

  const resource = await client.getLandingInfo("AbC123");
  ok("401 envelope: retry succeeds", resource !== null);
  eq("401 envelope: logged in twice", loginCount, 2);
  eq(
    "401 envelope: retry used the new token",
    calls.filter((c) => c.url.pathname === INFO_PATH).pop()?.headers.Authorization,
    "Bearer token-2",
  );
}

{
  // Repeated 401 → one retry only, then EcloudApiError (no loop)
  let loginCount = 0;
  let infoCount = 0;
  const { client } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) {
      loginCount += 1;
      return loginOk(`token-${loginCount}`);
    }
    infoCount += 1;
    return { status: 401, body: { code: 401, msg: "unauthorized" } };
  });

  await expectError(
    "401 repeated: throws after one retry",
    () => client.getLandingInfo("AbC123"),
    (error) =>
      error instanceof EcloudApiError &&
      error.code === 401 &&
      error.message.includes("接続期限"),
  );
  eq("401 repeated: login count", loginCount, 2);
  eq("401 repeated: info count", infoCount, 2);
}

{
  // Re-login after 401 must not replay infinitely when login itself fails
  let loginCount = 0;
  let infoCount = 0;
  const { client } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) {
      loginCount += 1;
      if (loginCount > 1) return { status: 200, body: { code: 500, msg: "login failed" } };
      return loginOk("token-1");
    }
    infoCount += 1;
    return { status: 401, body: { code: 401, msg: "unauthorized" } };
  });

  await expectError(
    "401 then login failure: login error propagates",
    () => client.getLandingInfo("AbC123"),
    (error) =>
      error instanceof EcloudApiError &&
      error.message.includes("ゲストログイン") &&
      !error.message.includes("token-1"),
  );
  eq("401 then login failure: login count", loginCount, 2);
  eq("401 then login failure: info count", infoCount, 1);
}

// ---------------------------------------------------------------
// 8. error handling
// ---------------------------------------------------------------
{
  // data: null on info_by_links → not found
  const { client } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-a");
    return infoOk(null);
  });

  eq("not found: getLandingInfo returns null", await client.getLandingInfo("zzzz99"), null);

  await expectError(
    "not found: extract throws EcloudNotFoundError",
    () => extractEcloudShare(new URL("https://www.ecloud.website/zzzz99"), client),
    (error) =>
      error instanceof EcloudNotFoundError &&
      error.message.includes("見つかりませんでした") &&
      !error.message.includes("token-a"),
  );

  await expectError(
    "not found: resolvePlaybackUrl throws EcloudNotFoundError",
    () => client.resolvePlaybackUrl("zzzz99"),
    (error) =>
      error instanceof EcloudNotFoundError &&
      error.message.includes("見つかりませんでした"),
  );
}

{
  // login failures
  const business = createMockEcloud(() => ({
    status: 200,
    body: { code: 500, msg: "device blocked", data: null },
  }));
  await expectError(
    "login: business error",
    () => business.client.login(),
    (error) =>
      error instanceof EcloudApiError &&
      error.code === 500 &&
      error.message.includes("ゲストログイン") &&
      error.serverMessage === "device blocked",
  );

  const http503 = createMockEcloud(() => ({ status: 503, body: { code: 503 } }));
  await expectError(
    "login: HTTP 503",
    () => http503.client.login(),
    (error) =>
      error instanceof EcloudApiError && error.message.includes("HTTP 503"),
  );

  const http401 = createMockEcloud(() => ({ status: 401, body: {} }));
  await expectError(
    "login: HTTP 401",
    () => http401.client.login(),
    (error) =>
      error instanceof EcloudApiError && error.message.includes("ゲストログイン"),
  );

  const missingToken = createMockEcloud(() => ({
    status: 200,
    body: { code: 0, msg: "", data: { userId: "1", accessToken: "" } },
  }));
  await expectError(
    "login: empty token is rejected",
    () => missingToken.client.login(),
    (error) => error instanceof EcloudApiError && error.message.includes("ゲストログイン"),
  );

  const invalidLogin = createMockEcloud(() => ({ status: 200, rawBody: "not json" }));
  await expectError(
    "login: non-JSON response",
    () => invalidLogin.client.login(),
    (error) =>
      error instanceof EcloudApiError && error.message.includes("正しい応答"),
  );

  const network = createMockEcloud(() => {
    throw new TypeError("network down");
  });
  await expectError(
    "login: network failure",
    () => network.client.login(),
    (error) =>
      error instanceof EcloudApiError && error.message.includes("ネットワーク接続"),
  );
}

{
  // info failures
  const business = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-secret-a");
    return { status: 200, body: { code: 1001, msg: "link disabled", data: null } };
  });
  await expectError(
    "info: business error",
    () => business.client.getLandingInfo("AbC123"),
    (error) =>
      error instanceof EcloudApiError &&
      error.code === 1001 &&
      error.message.includes("code 1001") &&
      error.message.includes("link disabled") &&
      !error.message.includes("token-secret-a"),
  );

  const http500 = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-a");
    return { status: 500, body: { code: 500, msg: "oops" } };
  });
  await expectError(
    "info: HTTP 500",
    () => http500.client.getLandingInfo("AbC123"),
    (error) => error instanceof EcloudApiError && error.message.includes("HTTP 500"),
  );

  const invalidShape = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-a");
    return infoOk({ something: "else" });
  });
  await expectError(
    "info: non-null data without isFolder is invalid response",
    () => invalidShape.client.getLandingInfo("AbC123"),
    (error) =>
      error instanceof EcloudApiError && error.message.includes("正しい応答"),
  );

  const nonJson = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-a");
    return { status: 200, rawBody: "<html>blocked</html>" };
  });
  await expectError(
    "info: non-JSON body is invalid response",
    () => nonJson.client.getLandingInfo("AbC123"),
    (error) =>
      error instanceof EcloudApiError && error.message.includes("正しい応答"),
  );

  const network = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-a");
    throw new TypeError("offline");
  });
  await expectError(
    "info: network failure",
    () => network.client.getLandingInfo("AbC123"),
    (error) =>
      error instanceof EcloudApiError && error.message.includes("ネットワーク接続"),
  );

  const pageMissingList = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-a");
    return infoOk({ total: 0 });
  });
  await expectError(
    "page: missing list is invalid response",
    () => pageMissingList.client.getLandingPage("AbC123"),
    (error) =>
      error instanceof EcloudApiError && error.message.includes("正しい応答"),
  );
}

// ---------------------------------------------------------------
// 9. folder listing, pagination and nested folders (folderPath)
// ---------------------------------------------------------------
{
  const rootInfo = {
    netDiskInfo: {
      id: 1,
      isFolder: true,
      name: "ROOT",
      landingPage: "ROOT01",
      coverImage: "https://cdn.ecloud.website/folder.jpg",
    },
    folderName: "旅行まとめ",
    extraInfo: { externalLinks: "ROOT01", channelName: "旅チャンネル", sortOrder: "1" },
    advertisementInfo: { externalLinks: "ROOT01" },
  };

  const rootPage1 = [
    {
      id: 101,
      isFolder: false,
      name: "クリップ1.mp4",
      landingPage: "VID001",
      mimeType: "video/mp4",
      m3u8Url: "https://cdn.ecloud.website/101.m3u8",
      coverImage: "https://cdn.ecloud.website/101.jpg",
      fileSize: 1000,
    },
    {
      netDiskInfo: {
        id: 102,
        isFolder: false,
        name: "クリップ2.mov",
        landingPage: "VID002",
        mimeType: "video/quicktime",
        fileUrl: "https://cdn.ecloud.website/102.mov",
      },
      extraInfo: { channelName: "旅" },
    },
    {
      id: 103,
      isFolder: false,
      name: "写真.jpg",
      landingPage: "IMG001",
      mimeType: "image/jpeg",
      previewUrl: "https://cdn.ecloud.website/103.jpg",
    },
  ];

  const rootPage2 = [
    { id: 201, isFolder: true, name: "サブフォルダ", landingPage: "SUB001" },
    {
      id: 104,
      isFolder: false,
      name: "クリップ3.mp4",
      mimeType: "video/mp4",
      m3u8Url: "https://cdn.ecloud.website/104.m3u8",
    },
  ];

  const subPage1 = [
    {
      id: 301,
      isFolder: false,
      name: "深い動画.mkv",
      landingPage: "VID301",
      mimeType: "video/x-matroska",
      m3u8Url: "https://cdn.ecloud.website/301.m3u8",
    },
  ];

  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-folder");

    if (call.url.pathname === INFO_PATH) {
      eq("folder: info externalLinks", call.url.searchParams.get("externalLinks"), "ROOT01");
      return infoOk(rootInfo);
    }

    if (call.url.pathname === PAGE_PATH) {
      const link = call.url.searchParams.get("externalLinks");
      const pageNo = Number(call.url.searchParams.get("pageNo"));
      if (link === "ROOT01" && pageNo === 1) return pageOk(rootPage1, "5");
      if (link === "ROOT01" && pageNo === 2) return pageOk(rootPage2, "5");
      if (link === "SUB001" && pageNo === 1) return pageOk(subPage1, 1);
      return pageOk([], 0);
    }

    return { status: 404, body: { code: 404 } };
  });

  const shareUrl = "https://www.ecloud.website/ROOT01";
  const items = await extractEcloudShare(new URL(shareUrl), client);

  eq(
    "folder: items in order (images skipped)",
    // netDiskInfo の無い平坦な項目は id=disk.id（Glamo の collection() と同じ）
    items.map((item) => item.id),
    ["101", "VID002", "104", "301"],
  );
  eq(
    "folder: child titles",
    items.map((item) => item.title),
    ["クリップ1.mp4", "クリップ2.mov", "クリップ3.mp4", "深い動画.mkv"],
  );
  eq(
    "folder: root child covers",
    items[0]?.image,
    "https://cdn.ecloud.website/101.jpg",
  );
  eq(
    "folder: root child uses lazy media source",
    items[0]?.mediaSource,
    { provider: "ecloud", linkId: "VID001" },
  );
  eq("folder: root child stores no mediaUrl", items[0]?.mediaUrl, undefined);
  eq(
    "folder: wrapped child uses lazy media source",
    items[1]?.mediaSource,
    { provider: "ecloud", linkId: "VID002" },
  );
  eq(
    "folder: child without landingPage falls back to direct m3u8",
    items[2]?.mediaSource,
    undefined,
  );
  eq("folder: direct fallback url", items[2]?.mediaUrl, "https://cdn.ecloud.website/104.m3u8");
  eq("folder: root children have no folderPath", items[0]?.folderPath, undefined);
  eq("folder: wrapped child folderPath", items[1]?.folderPath, undefined);
  eq("folder: nested child folderPath", items[3]?.folderPath, ["サブフォルダ"]);
  eq(
    "folder: nested child uses lazy media source",
    items[3]?.mediaSource,
    { provider: "ecloud", linkId: "VID301" },
  );
  eq(
    "folder: all pageUrls are share url",
    items.every((item) => item.pageUrl === shareUrl),
    true,
  );

  const pageCalls = calls.filter((call) => call.url.pathname === PAGE_PATH);
  eq("folder: page request count", pageCalls.length, 3);
  eq(
    "folder: page targets",
    pageCalls.map((call) => [
      call.url.searchParams.get("externalLinks"),
      call.url.searchParams.get("pageNo"),
      call.url.searchParams.get("pageSize"),
      call.url.searchParams.get("packageName"),
    ]),
    [
      ["ROOT01", "1", "20", "website.ecloudapp.drivefiles"],
      ["ROOT01", "2", "20", "website.ecloudapp.drivefiles"],
      ["SUB001", "1", "20", "website.ecloudapp.drivefiles"],
    ],
  );
  eq(
    "folder: page calls carry bearer token",
    pageCalls.every((call) => call.headers.Authorization === "Bearer token-folder"),
    true,
  );
}

// ---------------------------------------------------------------
// 10. folder edge cases: fallback listing link, page sizes, limits
// ---------------------------------------------------------------
{
  // Root folder without landingPage → requested share code is used for listing
  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-root");
    if (call.url.pathname === INFO_PATH) {
      return infoOk({ isFolder: true, id: 9, name: "まとめ", description: "no landingPage" });
    }
    return pageOk([
      { id: "v1", isFolder: false, name: "v1.mp4", landingPage: "V1", mimeType: "video/mp4" },
    ]);
  });

  const items = await extractEcloudShare(new URL("https://www.ecloud.website/Root99"), client);
  eq("root folder: uses share code when landingPage missing", items.map((i) => i.id), ["v1"]);
  const pageCall = calls.find((call) => call.url.pathname === PAGE_PATH);
  eq("root folder: listing uses share code", pageCall?.url.searchParams.get("externalLinks"), "Root99");
  eq(
    "root folder: without total, confirms the next page then stops on repeat",
    calls.filter((c) => c.url.pathname === PAGE_PATH).length,
    2,
  );
}

{
  // maxDepth 0: subfolders are not fetched
  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-depth");
    if (call.url.pathname === INFO_PATH) {
      return infoOk({ netDiskInfo: { isFolder: true, name: "ROOT", landingPage: "R1" } });
    }
    const link = call.url.searchParams.get("externalLinks");
    if (link === "R1") {
      return pageOk([
        { id: "f1", isFolder: true, name: "サブ", landingPage: "S1" },
        { id: "v1", isFolder: false, name: "v1.mp4", landingPage: "V1", mimeType: "video/mp4" },
      ], 2);
    }
    return pageOk([
      { id: "deep", isFolder: false, name: "deep.mp4", landingPage: "D1", mimeType: "video/mp4" },
    ], 1);
  });

  const items = await extractEcloudShare(new URL("https://www.ecloud.website/R1"), client, {
    maxDepth: 0,
  });
  eq("maxDepth 0: only root videos", items.map((i) => i.id), ["v1"]);
  eq(
    "maxDepth 0: subfolder not requested",
    calls.some((call) => call.url.searchParams.get("externalLinks") === "S1"),
    false,
  );
}

{
  // maxItems 1 stops early
  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-max");
    if (call.url.pathname === INFO_PATH) {
      return infoOk({ netDiskInfo: { isFolder: true, name: "ROOT", landingPage: "R2" } });
    }
    return pageOk([
      { id: "v1", isFolder: false, name: "v1.mp4", landingPage: "V1", mimeType: "video/mp4" },
      { id: "v2", isFolder: false, name: "v2.mp4", landingPage: "V2", mimeType: "video/mp4" },
    ], 2);
  });

  const items = await extractEcloudShare(new URL("https://www.ecloud.website/R2"), client, {
    maxItems: 1,
  });
  eq("maxItems 1: single item", items.map((i) => i.id), ["v1"]);
  eq("maxItems 1: one page only", calls.filter((c) => c.url.pathname === PAGE_PATH).length, 1);
}

{
  // A server that ignores pageNo and repeats the same page must not loop forever
  const repeated = [
    { id: "v1", isFolder: false, name: "v1.mp4", landingPage: "V1", mimeType: "video/mp4" },
    { id: "v2", isFolder: false, name: "v2.mp4", landingPage: "V2", mimeType: "video/mp4" },
  ];
  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-repeat");
    if (call.url.pathname === INFO_PATH) {
      return infoOk({ netDiskInfo: { isFolder: true, name: "ROOT", landingPage: "R3" } });
    }
    return pageOk(repeated);
  });

  const items = await extractEcloudShare(new URL("https://www.ecloud.website/R3"), client);
  eq("repeated page: deduplicated items", items.map((i) => i.id), ["v1", "v2"]);
  eq("repeated page: stops after repeat detected", calls.filter((c) => c.url.pathname === PAGE_PATH).length, 2);
}

{
  // Page 2 failure returns partial results; page 1 failure propagates
  const { client } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-partial");
    if (call.url.pathname === INFO_PATH) {
      return infoOk({ netDiskInfo: { isFolder: true, name: "ROOT", landingPage: "R4" } });
    }
    const pageNo = call.url.searchParams.get("pageNo");
    if (pageNo === "1") {
      return pageOk([
        { id: "v1", isFolder: false, name: "v1.mp4", landingPage: "V1", mimeType: "video/mp4" },
      ], 3);
    }
    return { status: 500, body: { code: 500, msg: "oops" } };
  });

  const items = await extractEcloudShare(new URL("https://www.ecloud.website/R4"), client);
  eq("partial: first page items kept", items.map((i) => i.id), ["v1"]);

  const failingFirst = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-first");
    if (call.url.pathname === INFO_PATH) {
      return infoOk({ netDiskInfo: { isFolder: true, name: "ROOT", landingPage: "R5" } });
    }
    return { status: 500, body: { code: 500, msg: "oops" } };
  });
  await expectError(
    "partial: first page error propagates",
    () => extractEcloudShare(new URL("https://www.ecloud.website/R5"), failingFirst.client),
    (error) => error instanceof EcloudApiError && error.message.includes("HTTP 500"),
  );
}

{
  // A child folder pointing back to the already visited folder is ignored
  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-cycle");
    if (call.url.pathname === INFO_PATH) {
      return infoOk({ netDiskInfo: { isFolder: true, name: "ROOT", landingPage: "R6" } });
    }
    return pageOk([
      { id: "loop", isFolder: true, name: "ループ", landingPage: "R6" },
      { id: "v1", isFolder: false, name: "v1.mp4", landingPage: "V1", mimeType: "video/mp4" },
    ], 2);
  });

  const items = await extractEcloudShare(new URL("https://www.ecloud.website/R6"), client);
  eq("folder cycle: stops", items.map((i) => i.id), ["v1"]);
  eq("folder cycle: single page call", calls.filter((c) => c.url.pathname === PAGE_PATH).length, 1);
}

{
  // Folder root with video root and unknown non-video entries
  const { client } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-misc");
    if (call.url.pathname === INFO_PATH) {
      return infoOk(
        videoResource({
          mimeType: "application/pdf",
          name: "資料.pdf",
          m3u8Url: null,
          fileUrl: null,
        }),
      );
    }
    return pageOk([]);
  });
  const items = await extractEcloudShare(new URL("https://www.ecloud.website/AbC123"), client);
  eq("single non-video share: no items", items, []);
}

{
  // Invalid URL to extractor throws
  const { client } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-none");
    return infoOk(null);
  });
  await expectError(
    "extractor: invalid share url",
    () => extractEcloudShare(new URL("https://www.ecloud.website/"), client),
    (error) => error instanceof Error && error.message === "Invalid Ecloud share URL",
  );
}

// ---------------------------------------------------------------
// 11. lazy resolution: resolvePlaybackUrl / media-resolver wiring
// ---------------------------------------------------------------
{
  let resolveSeq = 0;
  let loginCount = 0;
  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) {
      loginCount += 1;
      return loginOk("token-resolve");
    }
    resolveSeq += 1;
    return infoOk(
      videoResource({
        name: `動画${resolveSeq}.mp4`,
        m3u8Url: `https://cdn.ecloud.website/v/index-${resolveSeq}.m3u8`,
        fileUrl: "https://cdn.ecloud.website/v/source.mp4",
        originUrl: "https://cdn.ecloud.website/v/origin",
      }),
    );
  });

  const source: MediaSource = { provider: "ecloud", linkId: "AbC123" };

  eq("resolve: usable mediaSource", isUsableMediaSource(source), true);
  eq("resolve: invalid mediaSource", isUsableMediaSource({ provider: "ecloud", linkId: " " }), false);
  eq("resolve: other provider", isUsableMediaSource({ provider: "other", linkId: "x" }), false);
  eq("resolve: mediaSource key", getMediaSourceKey(source), "ecloud:AbC123");
  eq("resolve: resolvable", hasResolvableMedia({ mediaSource: source }), true);
  eq("resolve: identity prefers mediaSource", getMediaIdentity({ mediaUrl: "https://stale", mediaSource: source }), "ecloud:AbC123");
  eq(
    "resolve: playback key",
    getPlaybackItemKey({ id: "VID001", mediaSource: source }),
    "VID001:ecloud:AbC123",
  );

  const first = await resolveMediaSource(source, { ecloudClient: client });
  const second = await resolveMediaSource(source, { ecloudClient: client });
  eq("resolve: m3u8Url preferred", first, "https://cdn.ecloud.website/v/index-1.m3u8");
  eq("resolve: resolved freshly each call", second, "https://cdn.ecloud.website/v/index-2.m3u8");
  eq("resolve: one login, two info calls", loginCount, 1);
  eq(
    "resolve: info calls",
    calls.filter((c) => c.url.pathname === INFO_PATH).map((c) => c.url.searchParams.get("externalLinks")),
    ["AbC123", "AbC123"],
  );

  const resolvedItem = await resolveItemMedia(
    {
      mediaUrl: "https://stale.example/old.m3u8",
      mediaSource: source,
      mediaHeaders: { Referer: "https://www.ecloud.website/" },
    },
    { ecloudClient: client },
  );
  eq("resolve: item ignores stale mediaUrl", resolvedItem?.url, "https://cdn.ecloud.website/v/index-3.m3u8");
  eq("resolve: item headers kept", resolvedItem?.headers, { Referer: "https://www.ecloud.website/" });

  const direct = await resolveItemMedia({ mediaUrl: "https://x/a.mp4", mediaHeaders: { A: "b" } });
  eq("resolve: direct url unchanged", direct, { url: "https://x/a.mp4", headers: { A: "b" } });
  eq("resolve: neither returns null", await resolveItemMedia({}), null);
}

{
  // Fallback order: m3u8Url → fileUrl → originUrl → error
  const cases: { name: string; fields: Record<string, unknown>; expected: string }[] = [
    {
      name: "fileUrl when no m3u8Url",
      fields: { m3u8Url: null, fileUrl: "https://cdn.ecloud.website/file.mp4", originUrl: "https://cdn.ecloud.website/origin" },
      expected: "https://cdn.ecloud.website/file.mp4",
    },
    {
      name: "originUrl when no m3u8Url/fileUrl",
      fields: { m3u8Url: "", fileUrl: null, originUrl: "https://cdn.ecloud.website/origin" },
      expected: "https://cdn.ecloud.website/origin",
    },
  ];

  for (const testCase of cases) {
    const { client } = createMockEcloud((call) => {
      if (call.url.pathname === LOGIN_PATH) return loginOk("token-fallback");
      return infoOk(videoResource(testCase.fields));
    });
    eq(`fallback: ${testCase.name}`, await client.resolvePlaybackUrl("AbC123"), testCase.expected);
  }

  const empty = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-empty");
    return infoOk(videoResource({ m3u8Url: null, fileUrl: null, originUrl: null }));
  });
  await expectError(
    "fallback: no url throws EcloudEmptyUrlError",
    () => empty.client.resolvePlaybackUrl("AbC123"),
    (error) =>
      error instanceof EcloudEmptyUrlError &&
      error.message.includes("動画URLを取得できませんでした") &&
      error.message.includes("削除"),
  );

  const notFound = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-nf");
    return infoOk(null);
  });
  await expectError(
    "fallback: null resource throws EcloudNotFoundError",
    () => resolveMediaSource({ provider: "ecloud", linkId: "ZZZZ99" }, { ecloudClient: notFound.client }),
    (error) =>
      error instanceof EcloudNotFoundError &&
      error.message.includes("見つかりませんでした"),
  );
}

// ---------------------------------------------------------------
// 12. lazy items flow into engine + media-resolver end to end
// ---------------------------------------------------------------
{
  let playSeq = 0;
  const { client } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-e2e");
    if (call.url.pathname === INFO_PATH) {
      if (call.url.searchParams.get("externalLinks") === "ROOT01") {
        return infoOk({ netDiskInfo: { isFolder: true, name: "ROOT", landingPage: "ROOT01" } });
      }
      playSeq += 1;
      return infoOk(
        videoResource({
          name: "クリップ1.mp4",
          m3u8Url: `https://cdn.ecloud.website/play-${playSeq}.m3u8`,
        }),
      );
    }
    return pageOk([
      { id: "v1", isFolder: false, name: "クリップ1.mp4", landingPage: "VID001", mimeType: "video/mp4" },
    ], 1);
  });

  const registry = new AdapterRegistry();
  registry.register(createEcloudAdapter({ client }));
  const engine = new ScraperEngine({ registry });
  const result = await engine.scrape("https://ecloud.website/ROOT01");
  const item: ScrapedItem = result.items[0];
  eq("e2e: item has mediaSource only", item.mediaUrl, undefined);

  const media = await resolveItemMedia(item, { ecloudClient: client });
  eq("e2e: playback url resolved for child", media?.url, "https://cdn.ecloud.website/play-1.m3u8");
  const mediaAgain = await resolveItemMedia(item, { ecloudClient: client });
  eq("e2e: second play resolves again", mediaAgain?.url, "https://cdn.ecloud.website/play-2.m3u8");
}

// ---------------------------------------------------------------
// 13. ecloud-douga.com mirror host
// ---------------------------------------------------------------
{
  eq("douga host: bare", isEcloudHost("ecloud-douga.com"), true);
  eq("douga host: www", isEcloudHost("www.ecloud-douga.com"), true);
  eq("douga host: subdomain", isEcloudHost("share.ecloud-douga.com"), true);
  eq("douga host: lookalike prefix", isEcloudHost("not-ecloud-douga.com"), false);
  eq("douga host: lookalike suffix", isEcloudHost("ecloud-douga.com.evil.example"), false);
  eq("douga host: other tld", isEcloudHost("ecloud-douga.net"), false);

  eq(
    "douga code: bare host preserves exact case",
    parseEcloudShareCode("https://ecloud-douga.com/irdl8D"),
    "irdl8D",
  );
  eq(
    "douga code: www host preserves exact case",
    parseEcloudShareCode("https://www.ecloud-douga.com/irdl8D"),
    "irdl8D",
  );
  eq(
    "douga code: trailing slash",
    parseEcloudShareCode("https://ecloud-douga.com/irdl8D/"),
    "irdl8D",
  );
  eq(
    "douga code: query and hash",
    parseEcloudShareCode("https://ecloud-douga.com/irdl8D?from=app#top"),
    "irdl8D",
  );
  eq(
    "douga code: nested ?url= link",
    parseEcloudShareCode(
      "https://ecloud-douga.com/?url=https%3A%2F%2Fecloud-douga.com%2Firdl8D",
    ),
    "irdl8D",
  );
  eq(
    "douga code: root has no code",
    parseEcloudShareCode("https://ecloud-douga.com/"),
    null,
  );
  eq(
    "douga code: privacy page is rejected",
    parseEcloudShareCode("https://ecloud-douga.com/privacy.html"),
    null,
  );
  eq(
    "douga code: lookalike host is rejected",
    parseEcloudShareCode("https://ecloud-douga.com.evil.example/irdl8D"),
    null,
  );

  eq(
    "douga matches: bare host",
    ecloudAdapter.matches(new URL("https://ecloud-douga.com/irdl8D")),
    true,
  );
  eq(
    "douga matches: www host with query",
    ecloudAdapter.matches(new URL("https://www.ecloud-douga.com/irdl8D?x=1")),
    true,
  );
  eq(
    "douga matches: lookalike host is rejected",
    ecloudAdapter.matches(new URL("https://not-ecloud-douga.com/irdl8D")),
    false,
  );
  eq(
    "douga matches: privacy page is rejected",
    ecloudAdapter.matches(new URL("https://ecloud-douga.com/privacy.html")),
    false,
  );

  const registry = new AdapterRegistry();
  registerAllAdapters(registry);
  eq(
    "douga registry: resolves to ecloud adapter",
    registry.resolve(new URL("https://ecloud-douga.com/irdl8D"))?.name,
    "ecloud",
  );
}

// ---------------------------------------------------------------
// 14. fallback picker option + custom mirror host
// ---------------------------------------------------------------
{
  ok(
    "ad-hoc kinds: includes ecloud",
    ADAPTER_KINDS.some((entry) => entry.kind === "ecloud"),
  );

  const customAdapter = createEcloudAdapter({ hostname: "custom-mirror.example" });
  eq("ad-hoc ecloud: hostname normalized", customAdapter.hostname, "custom-mirror.example");
  eq("ad-hoc ecloud: mode is direct", customAdapter.mode, "direct");
  eq(
    "ad-hoc ecloud: matches custom host",
    customAdapter.matches(new URL("https://custom-mirror.example/irdl8D")),
    true,
  );
  eq(
    "ad-hoc ecloud: matches www custom host",
    customAdapter.matches(new URL("https://www.custom-mirror.example/irdl8D/")),
    true,
  );
  eq(
    "ad-hoc ecloud: rejects lookalike host",
    customAdapter.matches(new URL("https://custom-mirror.example.evil.test/irdl8D")),
    false,
  );
  eq(
    "ad-hoc ecloud: rejects other host",
    customAdapter.matches(new URL("https://example.com/irdl8D")),
    false,
  );
  eq(
    "ad-hoc ecloud: custom extractor parses non-ecloud host",
    parseEcloudShareCode("https://custom-mirror.example/irdl8D", {
      hostname: "custom-mirror.example",
    }),
    "irdl8D",
  );
  eq(
    "ad-hoc ecloud: parser still rejects custom host without option",
    parseEcloudShareCode("https://custom-mirror.example/irdl8D"),
    null,
  );

  const byKind = createAdapterByKind("ecloud", "www.custom-mirror.example");
  eq("ad-hoc by kind: hostname strips www", byKind.hostname, "custom-mirror.example");
  eq("ad-hoc by kind: mode is direct", byKind.mode, "direct");
  eq(
    "ad-hoc by kind: matches original URL host",
    byKind.matches(new URL("https://www.custom-mirror.example/irdl8D")),
    true,
  );
}

{
  // End-to-end: choose Ecloud in the fallback picker for a random mirror host.
  // mode: "direct" must skip page HTML fetch and preserve the share code's exact case.
  const { client, calls } = createMockEcloud((call) => {
    if (call.url.pathname === LOGIN_PATH) return loginOk("token-custom");
    if (call.url.pathname === INFO_PATH) {
      eq(
        "custom e2e: info externalLinks preserves case",
        call.url.searchParams.get("externalLinks"),
        "irdl8D",
      );
      return infoOk(videoResource({ name: "カスタム.mp4", landingPage: "irdl8D" }));
    }
    return { status: 404, body: { code: 404 } };
  });

  let htmlFetches = 0;
  const forbiddenFetcher = {
    load: async () => {
      htmlFetches += 1;
      throw new Error("HTML fetch should not be called in direct mode");
    },
  } as unknown as Fetcher;

  const adapter = createEcloudAdapter({
    hostname: "custom-mirror.example",
    name: "ecloud",
    client,
  });
  const registry = new AdapterRegistry();
  registry.register(adapter);
  const engine = new ScraperEngine({ registry, fetcher: forbiddenFetcher });

  const result = await engine.scrape("https://www.custom-mirror.example/irdl8D");
  eq("custom e2e: adapter id", result.adapterId, "ecloud");
  eq("custom e2e: single item", result.items.length, 1);
  eq("custom e2e: item linkId preserves case", result.items[0]?.mediaSource, {
    provider: "ecloud",
    linkId: "irdl8D",
  });
  eq("custom e2e: only login + info calls", calls.length, 2);
  eq("custom e2e: no page HTML fetch", htmlFetches, 0);

  // A custom adapter registered after a manual pick must resolve later URLs too.
  eq(
    "custom e2e: registry resolves www host",
    registry.resolve(new URL("https://www.custom-mirror.example/irdl8D"))?.name,
    "ecloud",
  );
  eq(
    "custom e2e: registry rejects lookalike",
    registry.resolve(new URL("https://custom-mirror.example.evil.test/irdl8D")),
    undefined,
  );
}

{
  // End-to-end through the actual fallback picker factory (default client + stubbed fetch).
  const originalFetch = globalThis.fetch;
  const fetchedUrls: string[] = [];
  globalThis.fetch = (async (
    input: string | URL | Request,
    _init?: RequestInit,
  ): Promise<Response> => {
    const urlString =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    fetchedUrls.push(urlString);
    const path = new URL(urlString).pathname;
    if (path === LOGIN_PATH) {
      return jsonResponse({
        code: 0,
        msg: "",
        data: {
          userId: 1002345,
          accessToken: "token-picker-e2e",
          expiresTime: Date.now() + 3 * 24 * 60 * 60 * 1000,
        },
      });
    }
    if (path === INFO_PATH) {
      return jsonResponse({
        code: 0,
        msg: "",
        data: videoResource({ name: "ピッカー.mp4", landingPage: "irdl8D" }),
      });
    }
    return jsonResponse({ code: 404 }, 404);
  }) as typeof fetch;

  try {
    let htmlFetches = 0;
    const forbiddenFetcher = {
      load: async () => {
        htmlFetches += 1;
        throw new Error("HTML fetch should not be called in direct mode");
      },
    } as unknown as Fetcher;

    const adapter = createAdapterByKind("ecloud", "www.some-random-domain.com");
    const registry = new AdapterRegistry();
    registry.register(adapter);
    const engine = new ScraperEngine({ registry, fetcher: forbiddenFetcher });
    const result = await engine.scrape("https://www.some-random-domain.com/irdl8D");

    eq("picker e2e: single item", result.items.length, 1);
    eq("picker e2e: linkId preserves case", result.items[0]?.mediaSource, {
      provider: "ecloud",
      linkId: "irdl8D",
    });
    eq("picker e2e: no page HTML fetch", htmlFetches, 0);
    eq(
      "picker e2e: info externalLinks preserves case",
      new URL(fetchedUrls[1] ?? "https://invalid.test").searchParams.get("externalLinks"),
      "irdl8D",
    );
    eq(
      "picker e2e: registry selects manually picked adapter",
      registry.resolve(new URL("https://www.some-random-domain.com/irdl8D"))?.hostname,
      adapter.hostname,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ---------------------------------------------------------------
// summary
// ---------------------------------------------------------------
if (failures.length > 0) {
  console.error(`\n${failures.length} ecloud test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} ecloud checks passed`);
