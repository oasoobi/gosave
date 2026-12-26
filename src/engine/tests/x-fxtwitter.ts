/**
 * Verification script for X (Twitter) support via FxEmbed API v2
 * (client / extractor / adapter / registry / engine direct mode).
 *
 * Run: bun src/engine/tests/x-fxtwitter.ts
 */

import { AdapterRegistry } from "../registry";
import { ScraperEngine } from "../engine";
import { registerAllAdapters } from "../adapters";
import {
  createFxTwitterClient,
  FxTwitterApiError,
  FXTWITTER_INVALID_RESPONSE_MESSAGE,
  FXTWITTER_NETWORK_MESSAGE,
  FXTWITTER_NOT_FOUND_MESSAGE,
  FXTWITTER_PRIVATE_MESSAGE,
  FXTWITTER_RATE_LIMITED_MESSAGE,
  FXTWITTER_RETRY_LATER_MESSAGE,
  FXTWITTER_TIMEOUT_MESSAGE,
  type FxTwitterClient,
  type FxTwitterStatus,
} from "../clients/fxtwitter";
import {
  buildXItemsFromStatus,
  extractFxTwitterStatus,
  isSupportedXHostname,
  parseXStatusUrl,
  pickBestVideoUrl,
  X_STATUS_URL_MESSAGE,
} from "../extractors/fxtwitter";
import {
  createXFxtwitterAdapter,
  xFxtwitterAdapter,
} from "../adapters/x-fxtwitter";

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function expectThrows(
  name: string,
  fn: () => Promise<unknown>,
): Promise<Error | undefined> {
  try {
    await fn();
    failures.push(`${name}: expected an error, but it resolved`);
    console.error(`FAIL ${name}: expected an error`);
    return undefined;
  } catch (error) {
    passed++;
    return error instanceof Error ? error : new Error(String(error));
  }
}

const STATUS_ID = "2102748685792596449";
const VIDEO_ID = "2102748623029059584";
const HIGH_MP4 = `https://video.twimg.com/amplify_video/${VIDEO_ID}/vid/avc1/1920x1080/high.mp4?tag=16`;
const MID_MP4 = `https://video.twimg.com/amplify_video/${VIDEO_ID}/vid/avc1/1280x720/mid.mp4?tag=16`;
const LOW_MP4 = `https://video.twimg.com/amplify_video/${VIDEO_ID}/vid/avc1/480x270/low.mp4?tag=16`;
const M3U8 = `https://video.twimg.com/amplify_video/${VIDEO_ID}/pl/abc.m3u8?tag=16`;
const THUMBNAIL = "https://pbs.twimg.com/media/HS52yQzXMAAHHLy.jpg";
const TWEET_URL = `https://x.com/NASA/status/${STATUS_ID}`;
const TWEET_TEXT =
  "Get in, we're going up! 🚀\n\nJoin us for MAX POWER, a new aerospace festival happening Nov 7-8 at @NASAKennedy.";

function makeFormats(prefix = "") {
  return [
    { url: `${prefix}${M3U8}`, container: "m3u8" },
    {
      url: `${prefix}${LOW_MP4}`,
      bitrate: 288000,
      container: "mp4",
      width: 480,
      height: 270,
      size: 1000,
    },
    {
      url: `${prefix}${MID_MP4}`,
      bitrate: 2176000,
      container: "mp4",
      width: 1280,
      height: 720,
      size: 2000,
    },
    {
      url: `${prefix}${HIGH_MP4}`,
      bitrate: 10368000,
      container: "mp4",
      width: 1920,
      height: 1080,
      size: 3000,
    },
  ];
}

function videoMedia(
  id = VIDEO_ID,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    url: HIGH_MP4,
    thumbnail_url: THUMBNAIL,
    duration: 30.03,
    width: 720,
    height: 405,
    format: "video/mp4",
    type: "video",
    formats: makeFormats(),
    ...overrides,
  };
}

function sampleStatus(
  overrides: Record<string, unknown> = {},
): FxTwitterStatus {
  const video = videoMedia();
  return {
    type: "status",
    id: STATUS_ID,
    url: TWEET_URL,
    text: TWEET_TEXT,
    author: { screen_name: "NASA", name: "NASA" },
    created_at: "Wed Sep 23 13:15:28 +0000 2026",
    created_timestamp: 1790169328,
    media: {
      all: [video],
      videos: [video],
    },
    ...overrides,
  } as FxTwitterStatus;
}

function clientReturning(status: FxTwitterStatus) {
  let calls = 0;
  let lastId = "";
  const client = {
    getStatus: async (id: string) => {
      calls++;
      lastId = id;
      return status;
    },
  } as unknown as FxTwitterClient;
  return { client, get calls() { return calls; }, get lastId() { return lastId; } };
}

// ---- hostname matching ----
{
  const supported = [
    "x.com",
    "www.x.com",
    "mobile.x.com",
    "twitter.com",
    "www.twitter.com",
    "mobile.twitter.com",
    "fxtwitter.com",
    "www.fxtwitter.com",
    "fixupx.com",
    "www.fixupx.com",
    "vxtwitter.com",
    "www.vxtwitter.com",
    "X.COM",
    "WWW.X.COM",
    "x.com.",
  ];
  for (const host of supported) {
    eq(`host: supported ${host}`, isSupportedXHostname(host), true);
  }

  const unsupported = [
    "x.com.evil.com",
    "notx.com",
    "twitter.com.example.com",
    "twimgfile.com",
    "twfiles.com",
    "twitterfile.com",
    "video.twimg.jp",
    "video.twimg1.com",
    "cdn.twimg-album.com",
    "example.com",
    "",
    "   ",
    undefined,
    null,
  ];
  for (const host of unsupported) {
    eq(`host: unsupported ${String(host)}`, isSupportedXHostname(host as string), false);
  }
}

// ---- URL parsing ----
{
  const cases: [string, string | null][] = [
    [`https://x.com/NASA/status/${STATUS_ID}`, STATUS_ID],
    [`https://www.x.com/NASA/status/${STATUS_ID}`, STATUS_ID],
    [`https://mobile.x.com/NASA/status/${STATUS_ID}`, STATUS_ID],
    [`https://twitter.com/NASA/status/${STATUS_ID}`, STATUS_ID],
    [`https://www.twitter.com/NASA/status/${STATUS_ID}`, STATUS_ID],
    [`https://mobile.twitter.com/NASA/status/${STATUS_ID}`, STATUS_ID],
    [`https://fxtwitter.com/NASA/status/${STATUS_ID}`, STATUS_ID],
    [`https://fixupx.com/NASA/status/${STATUS_ID}`, STATUS_ID],
    [`https://vxtwitter.com/NASA/status/${STATUS_ID}`, STATUS_ID],
    [`https://x.com/NASA/status/${STATUS_ID}?s=20&t=abcdef`, STATUS_ID],
    [`https://x.com/NASA/status/${STATUS_ID}?s=20&t=abcdef#frag`, STATUS_ID],
    [`https://x.com/NASA/status/${STATUS_ID}/`, STATUS_ID],
    [`https://x.com/NASA/status/${STATUS_ID}/video/1`, STATUS_ID],
    [`https://x.com/NASA/status/${STATUS_ID}/photo/1`, STATUS_ID],
    [`https://x.com/NASA/status/${STATUS_ID}/video/1?s=20`, STATUS_ID],
    [`https://x.com/i/status/${STATUS_ID}`, STATUS_ID],
    [`https://x.com/i/web/status/${STATUS_ID}`, STATUS_ID],
    [`https://twitter.com/i/web/status/${STATUS_ID}/video/1`, STATUS_ID],
    [`https://x.com/a_b_c/status/1`, "1"],
    // 非ポストURL
    ["https://x.com/NASA", null],
    ["https://x.com/home", null],
    ["https://x.com/", null],
    [`https://x.com/NASA/status/abc`, null],
    [`https://x.com/NASA/statuses/${STATUS_ID}`, null],
    [`https://x.com/NASA/status/${STATUS_ID}/video/abc`, null],
    ["https://x.com.evil.com/NASA/status/123", null],
    ["https://example.com/NASA/status/123", null],
    ["not a url", null],
  ];

  for (const [url, expected] of cases) {
    const parsed = parseXStatusUrl(url);
    eq(`parse: ${url}`, parsed?.statusId ?? null, expected);
  }
}

// ---- pickBestVideoUrl ----
{
  const best = pickBestVideoUrl(videoMedia() as never);
  eq("select: highest bitrate mp4 over m3u8 and low bitrate", best, HIGH_MP4);

  const tieBreakArea = pickBestVideoUrl({
    type: "video",
    formats: [
      { url: "https://vid.example/small.mp4", container: "mp4", bitrate: 1000, width: 640, height: 360, size: 300 },
      { url: "https://vid.example/large.mp4", container: "mp4", bitrate: 1000, width: 1280, height: 720, size: 100 },
    ],
  });
  eq("select: tie-break by area when bitrate is equal", tieBreakArea, "https://vid.example/large.mp4");

  const tieBreakSize = pickBestVideoUrl({
    type: "video",
    formats: [
      { url: "https://vid.example/a.mp4", container: "mp4", bitrate: 1000, width: 640, height: 360, size: 100 },
      { url: "https://vid.example/b.mp4", container: "mp4", bitrate: 1000, width: 640, height: 360, size: 500 },
    ],
  });
  eq("select: tie-break by size when bitrate and area are equal", tieBreakSize, "https://vid.example/b.mp4");

  const ignoresInvalid = pickBestVideoUrl({
    type: "video",
    formats: [
      { url: "http://insecure.example/a.mp4", container: "mp4", bitrate: 999999, width: 3840, height: 2160 },
      { url: "https://vid.example/ok.mp4", container: "MP4", bitrate: 100, width: 640, height: 360 },
      { url: "https://vid.example/stream.m3u8", container: "m3u8", bitrate: 9999999, width: 3840, height: 2160 },
    ],
  });
  eq("select: ignores non-https and non-mp4 formats", ignoresInvalid, "https://vid.example/ok.mp4");

  const fallback = pickBestVideoUrl({
    type: "video",
    url: "https://video.twimg.com/fallback/video.mp4?tag=16",
    formats: [{ url: M3U8, container: "m3u8" }],
  });
  eq("select: falls back to video.url when no mp4 format", fallback, "https://video.twimg.com/fallback/video.mp4?tag=16");

  const fallbackNoFormats = pickBestVideoUrl({
    type: "gif",
    url: "https://video.twimg.com/gif/loop.mp4",
  });
  eq("select: falls back to video.url when formats missing", fallbackNoFormats, "https://video.twimg.com/gif/loop.mp4");

  eq(
    "select: undefined when fallback url is not https",
    pickBestVideoUrl({ type: "video", url: "http://video.twimg.com/x.mp4", formats: [] }),
    undefined,
  );
  eq(
    "select: undefined when nothing is usable",
    pickBestVideoUrl({ type: "video", formats: [] }),
    undefined,
  );
}

// ---- buildXItemsFromStatus: basic fields ----
{
  const status = sampleStatus();
  const items = buildXItemsFromStatus(status, STATUS_ID);
  eq("basic: item count", items.length, 1);
  const item = items[0];
  eq("basic: id = video.id", item.id, VIDEO_ID);
  eq("basic: mediaUrl = highest bitrate mp4", item.mediaUrl, HIGH_MP4);
  eq("basic: pageUrl = status.url", item.pageUrl, TWEET_URL);
  eq("basic: image = thumbnail_url", item.image, THUMBNAIL);
  eq("basic: publishedAt = created_at", item.publishedAt, "Wed Sep 23 13:15:28 +0000 2026");
  eq("basic: no mediaSource", item.mediaSource, undefined);
  ok("basic: title starts with @NASA", item.title.startsWith("@NASA "));
  ok("basic: title ends with .mp4", item.title.endsWith(".mp4"));
  ok("basic: title has no whitespace newlines", !/[\r\n\t]/.test(item.title));
  ok("basic: description collapses newlines", !/[\r\n]/.test(item.description ?? ""));
  ok("basic: description starts with tweet text", (item.description ?? "").startsWith("Get in, we're going up! 🚀 Join us"));
  ok("basic: title length <= 105", item.title.length <= 105);
}

// ---- buildXItemsFromStatus: media selection rules ----
{
  // 引用ポストの動画は無視する
  const quoted = sampleStatus({
    quote: {
      id: "999",
      text: "quoted text",
      media: { videos: [videoMedia("quote-video", { url: "https://video.twimg.com/quote/q.mp4" })] },
    },
  });
  const items = buildXItemsFromStatus(quoted, STATUS_ID);
  eq("quote: only original video is returned", items.map((i) => i.id), [VIDEO_ID]);
  eq("quote: original mediaUrl intact", items[0].mediaUrl, HIGH_MP4);

  // 引用ポストだけに動画がある場合は空
  const quoteOnly = sampleStatus({
    media: undefined,
    quote: { media: { videos: [videoMedia("quote-video")] } },
  });
  eq("quote: quote-only post returns empty", buildXItemsFromStatus(quoteOnly, STATUS_ID), []);

  // 画像のみのポストは空
  const photoOnly = sampleStatus({
    media: {
      all: [
        { id: "p1", type: "photo", url: "https://pbs.twimg.com/media/p1.jpg" },
        { id: "p2", type: "photo", url: "https://pbs.twimg.com/media/p2.jpg" },
      ],
      photos: [
        { id: "p1", type: "photo", url: "https://pbs.twimg.com/media/p1.jpg" },
      ],
      videos: [],
    },
  });
  eq("photo-only: returns empty", buildXItemsFromStatus(photoOnly, STATUS_ID), []);

  // テキストのみも空
  eq("text-only: returns empty", buildXItemsFromStatus(sampleStatus({ media: undefined }), STATUS_ID), []);

  // media.videos が無ければ media.all から video / gif だけ拾う
  const allOnly = sampleStatus({
    media: {
      all: [
        { id: "p1", type: "photo", url: "https://pbs.twimg.com/media/p1.jpg" },
        { id: "v1", type: "video", url: "https://video.twimg.com/v1.mp4", thumbnail_url: "https://pbs.twimg.com/media/v1.jpg" },
        { id: "g1", type: "gif", url: "https://video.twimg.com/g1.mp4", thumbnail_url: "https://pbs.twimg.com/media/g1.jpg" },
      ],
    },
  });
  const allItems = buildXItemsFromStatus(allOnly, STATUS_ID);
  eq("media.all fallback: videos and gifs only", allItems.map((i) => i.id), ["v1", "g1"]);
  eq("media.all fallback: gif uses video.url", allItems[1].mediaUrl, "https://video.twimg.com/g1.mp4");

  // GIF を media.videos に含める（type: "gif"）
  const gifStatus = sampleStatus({
    media: {
      all: [videoMedia("gvid", { type: "gif", formats: [], url: "https://video.twimg.com/tweet_video/gvid.mp4" })],
      videos: [videoMedia("gvid", { type: "gif", formats: [], url: "https://video.twimg.com/tweet_video/gvid.mp4" })],
    },
  });
  const gifItems = buildXItemsFromStatus(gifStatus, STATUS_ID);
  eq("gif: included from media.videos", gifItems.length, 1);
  eq("gif: mediaUrl", gifItems[0].mediaUrl, "https://video.twimg.com/tweet_video/gvid.mp4");
  ok("gif: title ends with .mp4", gifItems[0].title.endsWith(".mp4"));

  // 複数動画のポスト
  const multi = sampleStatus({
    media: {
      all: [videoMedia("v-one"), videoMedia("v-two")],
      videos: [videoMedia("v-one"), videoMedia("v-two")],
    },
  });
  const multiItems = buildXItemsFromStatus(multi, STATUS_ID);
  eq("multi: count", multiItems.length, 2);
  eq("multi: ids", multiItems.map((i) => i.id), ["v-one", "v-two"]);
  ok("multi: first title has (1)", multiItems[0].title.endsWith(" (1).mp4"));
  ok("multi: second title has (2)", multiItems[1].title.endsWith(" (2).mp4"));
  eq("multi: same pageUrl", multiItems[0].pageUrl, multiItems[1].pageUrl);

  // video.id が無い場合は statusId-index
  const noId = sampleStatus({
    media: { videos: [videoMedia(undefined as unknown as string)] },
  });
  const noIdStatus = noId.media!.videos![0];
  delete (noIdStatus as Record<string, unknown>).id;
  eq("id fallback: statusId-index", buildXItemsFromStatus(noId, STATUS_ID)[0].id, `${STATUS_ID}-0`);

  // 重複IDでも一意になる
  const dup = sampleStatus({
    media: { videos: [videoMedia("dup"), videoMedia("dup")] },
  });
  const dupIds = buildXItemsFromStatus(dup, STATUS_ID).map((i) => i.id);
  eq("id fallback: duplicate ids stay unique", new Set(dupIds).size, 2);

  // 再生URLが無い動画はスキップし、全部無ければ空
  const noUrl = sampleStatus({
    media: { videos: [{ id: "broken", type: "video" }] },
  });
  eq("skip: video without usable url", buildXItemsFromStatus(noUrl, STATUS_ID), []);
}

// ---- buildXItemsFromStatus: title / pageUrl / publishedAt ----
{
  const dirtyTitle = sampleStatus({
    text: 'Line1 / slash\n\nLine2: "quoted" <tag>?*|\\ end',
    author: { screen_name: "NASA" },
  });
  const title = buildXItemsFromStatus(dirtyTitle, STATUS_ID)[0].title;
  ok("title: no unsafe filename characters", !/[\\/:*?"<>|\r\n\t]/.test(title));
  ok("title: ends with .mp4", title.endsWith(".mp4"));
  ok("title: keeps @screen_name", title.startsWith("@NASA Line1 _ slash Line2_"));
  ok("title: length <= 105", title.length <= 105);

  const longText = "A".repeat(300);
  const longTitle = buildXItemsFromStatus(sampleStatus({ text: longText }), STATUS_ID)[0].title;
  ok("title: long tweet text is truncated", longTitle.length < 60);
  ok("title: long tweet title ends with .mp4", longTitle.endsWith(".mp4"));

  const noAuthorNoText = sampleStatus({
    id: undefined,
    text: "",
    author: undefined,
    url: undefined,
  });
  const fallbackItem = buildXItemsFromStatus(noAuthorNoText, "12345")[0];
  eq("title fallback: no author/text uses status id", fallbackItem.title, "X post 12345.mp4");
  eq("pageUrl fallback: no url and no author", fallbackItem.pageUrl, "https://x.com/i/status/12345");

  const noUrlWithAuthor = sampleStatus({ id: undefined, url: undefined, author: { screen_name: "NASA" } });
  eq(
    "pageUrl fallback: built from screen_name and id",
    buildXItemsFromStatus(noUrlWithAuthor, "12345")[0].pageUrl,
    "https://x.com/NASA/status/12345",
  );

  const noCreatedAt = sampleStatus({ created_at: undefined, created_timestamp: 1790169328 });
  eq(
    "publishedAt fallback: ISO from created_timestamp",
    buildXItemsFromStatus(noCreatedAt, STATUS_ID)[0].publishedAt,
    new Date(1790169328 * 1000).toISOString(),
  );

  const noDates = sampleStatus({ created_at: undefined, created_timestamp: undefined });
  eq("publishedAt: undefined when no dates", buildXItemsFromStatus(noDates, STATUS_ID)[0].publishedAt, undefined);

  const longDesc = buildXItemsFromStatus(sampleStatus({ text: "word ".repeat(200) }), STATUS_ID)[0].description ?? "";
  ok("description: truncated to <= 201 code points", Array.from(longDesc).length <= 201);
  ok("description: ends with ellipsis when truncated", longDesc.endsWith("…"));

  const noThumb = sampleStatus({
    media: { videos: [videoMedia(VIDEO_ID, { thumbnail_url: undefined })] },
  });
  eq("image: undefined when no thumbnail_url", buildXItemsFromStatus(noThumb, STATUS_ID)[0].image, undefined);

  // status.id が不正なら fallback の statusId を使う
  const badId = sampleStatus({ id: "not-a-number", url: undefined, author: undefined });
  eq(
    "status.id fallback: uses parsed statusId in pageUrl",
    buildXItemsFromStatus(badId, "777")[0].pageUrl,
    "https://x.com/i/status/777",
  );
}

// ---- client: request and success ----
{
  const calls: { url: string; init?: RequestInit }[] = [];
  const client = createFxTwitterClient({
    fetchImpl: async (input, init) => {
      calls.push({ url: String(input), init });
      return jsonResponse({ code: 200, status: sampleStatus() });
    },
  });

  const status = await client.getStatus(STATUS_ID);
  eq("client: returns status object", status.id, STATUS_ID);
  eq("client: request count", calls.length, 1);
  eq("client: API url", calls[0].url, `https://api.fxtwitter.com/2/status/${STATUS_ID}`);
  eq("client: method GET", calls[0].init?.method, "GET");
  const headers = calls[0].init?.headers as Record<string, string>;
  eq("client: User-Agent", headers["User-Agent"], "GoSave/1.0");
  eq("client: Accept json", headers.Accept, "application/json");
  ok("client: passes an AbortSignal", calls[0].init?.signal !== undefined);

  // カスタム userAgent / baseUrl
  const customCalls: string[] = [];
  const customClient = createFxTwitterClient({
    baseUrl: "https://example.test/",
    userAgent: "CustomUA/9.9",
    fetchImpl: async (input) => {
      customCalls.push(String(input));
      return jsonResponse({ code: 200, status: sampleStatus() });
    },
  });
  await customClient.getStatus("42");
  eq("client: custom baseUrl strips trailing slash", customCalls[0], "https://example.test/2/status/42");
}

// ---- client: error responses ----
{
  const run = async (name: string, body: unknown, httpStatus: number, expectedMessage: string) => {
    const client = createFxTwitterClient({
      fetchImpl: async () => jsonResponse(body, httpStatus),
    });
    const error = await expectThrows(`client error: ${name}`, () => client.getStatus("123"));
    ok(`client error: ${name} is FxTwitterApiError`, error instanceof FxTwitterApiError);
    eq(`client error: ${name} message`, error?.message, expectedMessage);
  };

  await run(
    "tombstone (200)",
    { code: 200, status: { type: "tombstone", id: "123" } },
    200,
    FXTWITTER_PRIVATE_MESSAGE,
  );
  await run(
    "401 PRIVATE_TWEET",
    { code: 401, message: "PRIVATE_TWEET", status: null },
    401,
    FXTWITTER_PRIVATE_MESSAGE,
  );
  await run(
    "403",
    { code: 403, message: "PRIVATE_TWEET", status: null },
    403,
    FXTWITTER_PRIVATE_MESSAGE,
  );
  await run(
    "404 NOT_FOUND",
    { code: 404, message: "NOT_FOUND", status: null },
    404,
    FXTWITTER_NOT_FOUND_MESSAGE,
  );
  await run(
    "500 API_FAIL",
    { code: 500, message: "API_FAIL", status: null },
    500,
    FXTWITTER_RETRY_LATER_MESSAGE,
  );
  await run(
    "HTTP 200 with JSON code 500",
    { code: 500, message: "API_FAIL", status: null },
    200,
    FXTWITTER_RETRY_LATER_MESSAGE,
  );
  await run(
    "502 bad gateway without json code",
    { message: "upstream error" },
    502,
    FXTWITTER_RETRY_LATER_MESSAGE,
  );
  await run(
    "429 rate limited",
    { code: 429, message: "TOO_MANY_REQUESTS", status: null },
    429,
    FXTWITTER_RATE_LIMITED_MESSAGE,
  );
  await run(
    "200 with status null",
    { code: 200, status: null },
    200,
    FXTWITTER_INVALID_RESPONSE_MESSAGE,
  );

  // メッセージだけに PRIVATE_TWEET / NOT_FOUND が入っている場合
  {
    const c1 = createFxTwitterClient({
      fetchImpl: async () => jsonResponse({ code: 500, message: "PRIVATE_TWEET" }, 500),
    });
    const e1 = await expectThrows("client error: message PRIVATE_TWEET", () => c1.getStatus("1"));
    eq("client error: message PRIVATE_TWEET message", e1?.message, FXTWITTER_PRIVATE_MESSAGE);

    const c2 = createFxTwitterClient({
      fetchImpl: async () => jsonResponse({ code: 500, message: "NOT_FOUND" }, 500),
    });
    const e2 = await expectThrows("client error: message NOT_FOUND", () => c2.getStatus("1"));
    eq("client error: message NOT_FOUND message", e2?.message, FXTWITTER_NOT_FOUND_MESSAGE);
  }

  // JSON でない応答
  {
    const client = createFxTwitterClient({
      fetchImpl: async () => new Response("<html>oops</html>", { status: 200 }),
    });
    const error = await expectThrows("client error: invalid JSON on 200", () => client.getStatus("1"));
    eq("client error: invalid JSON message", error?.message, FXTWITTER_INVALID_RESPONSE_MESSAGE);
  }

  // HTTP 404 で本文が JSON でなくても NOT_FOUND
  {
    const client = createFxTwitterClient({
      fetchImpl: async () => new Response("not json", { status: 404 }),
    });
    const error = await expectThrows("client error: non-JSON 404", () => client.getStatus("1"));
    eq("client error: non-JSON 404 message", error?.message, FXTWITTER_NOT_FOUND_MESSAGE);
  }

  // 想定外の code は code 付きメッセージ
  {
    const client = createFxTwitterClient({
      fetchImpl: async () => jsonResponse({ code: 418, message: "TEAPOT" }, 418),
    });
    const error = await expectThrows("client error: unknown code", () => client.getStatus("1"));
    ok("client error: unknown code includes code", (error?.message ?? "").includes("418"));
    eq("client error: unknown code is FxTwitterApiError", error instanceof FxTwitterApiError, true);
    eq("client error: unknown code has numeric code", (error as FxTwitterApiError).code, 418);
  }

  // 数値でない status ID は fetch せずエラー
  {
    let fetchCalled = false;
    const client = createFxTwitterClient({
      fetchImpl: async () => {
        fetchCalled = true;
        return jsonResponse({ code: 200, status: sampleStatus() });
      },
    });
    const error = await expectThrows("client error: non numeric id", () => client.getStatus("../etc"));
    eq("client error: non numeric id message", error?.message, FXTWITTER_INVALID_RESPONSE_MESSAGE);
    eq("client error: non numeric id does not fetch", fetchCalled, false);
  }
}

// ---- client: network and timeout ----
{
  const networkClient = createFxTwitterClient({
    fetchImpl: async () => {
      throw new Error("ECONNRESET");
    },
  });
  const networkError = await expectThrows("client: network error", () => networkClient.getStatus("123"));
  eq("client: network error message", networkError?.message, FXTWITTER_NETWORK_MESSAGE);

  let aborted = false;
  const timeoutClient = createFxTwitterClient({
    timeoutMs: 20,
    fetchImpl: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      }),
  });
  const started = Date.now();
  const timeoutError = await expectThrows("client: timeout", () => timeoutClient.getStatus("123"));
  ok("client: timeout elapsed quickly", Date.now() - started < 2000);
  eq("client: timeout message", timeoutError?.message, FXTWITTER_TIMEOUT_MESSAGE);
  eq("client: timeout aborts the request", aborted, true);

  // シグナルを無視する fetch でもタイムアウトできる
  const hangingClient = createFxTwitterClient({
    timeoutMs: 10,
    fetchImpl: () => new Promise<Response>(() => {}),
  });
  const hangError = await expectThrows("client: timeout with hanging fetch", () => hangingClient.getStatus("123"));
  eq("client: hanging fetch timeout message", hangError?.message, FXTWITTER_TIMEOUT_MESSAGE);
}

// ---- extractor: URL checks and success ----
{
  const fake = clientReturning(sampleStatus());

  const items = await extractFxTwitterStatus(
    new URL(`https://x.com/NASA/status/${STATUS_ID}/video/1?s=20`),
    fake.client,
  );
  eq("extractor: calls API with numeric status id", fake.lastId, STATUS_ID);
  eq("extractor: returns items", items.length, 1);
  eq("extractor: mediaUrl", items[0].mediaUrl, HIGH_MP4);
  eq("extractor: accepts www/mobile host", (await extractFxTwitterStatus(new URL(`https://mobile.twitter.com/NASA/status/${STATUS_ID}`), fake.client)).length, 1);

  const badUrls = [
    "https://x.com/NASA",
    "https://x.com/home",
    "https://x.com/",
    "https://x.com/NASA/status/not-a-number",
    "https://twitter.com/NASA/statuses/123",
    "https://fxtwitter.com/NASA",
  ];
  for (const bad of badUrls) {
    const tracker = clientReturning(sampleStatus());
    const error = await expectThrows(`extractor: non-status url ${bad}`, () =>
      extractFxTwitterStatus(new URL(bad), tracker.client),
    );
    eq(`extractor: non-status url message ${bad}`, error?.message, X_STATUS_URL_MESSAGE);
    eq(`extractor: non-status url does not call API ${bad}`, tracker.calls, 0);
  }

  // 非対応ホスト
  const unsupportedTracker = clientReturning(sampleStatus());
  const unsupportedError = await expectThrows("extractor: unsupported host", () =>
    extractFxTwitterStatus(new URL("https://example.com/NASA/status/123"), unsupportedTracker.client),
  );
  eq("extractor: unsupported host message", unsupportedError?.message, X_STATUS_URL_MESSAGE);
  eq("extractor: unsupported host does not call API", unsupportedTracker.calls, 0);

  // 空のポストは [] を返す（UI 側で「動画が見つかりませんでした」になる）
  const emptyFake = clientReturning(sampleStatus({ media: { all: [{ type: "photo" }], videos: [] } }));
  eq(
    "extractor: photo-only post returns []",
    await extractFxTwitterStatus(new URL(`https://x.com/NASA/status/${STATUS_ID}`), emptyFake.client),
    [],
  );

  // クライアントのエラーはそのまま伝わる
  const failingClient = createFxTwitterClient({
    fetchImpl: async () => jsonResponse({ code: 404, status: null }, 404),
  });
  const notFound = await expectThrows("extractor: propagates client error", () =>
    extractFxTwitterStatus(new URL(`https://x.com/NASA/status/${STATUS_ID}`), failingClient),
  );
  eq("extractor: propagates client error message", notFound?.message, FXTWITTER_NOT_FOUND_MESSAGE);
}

// ---- adapter and registry ----
{
  eq("adapter: hostname", xFxtwitterAdapter.hostname, "x.com");
  eq("adapter: name", xFxtwitterAdapter.name, "x-fxtwitter");
  eq("adapter: mode is direct", xFxtwitterAdapter.mode, "direct");
  eq("adapter: resolveDownloadUrl returns destination", xFxtwitterAdapter.resolveDownloadUrl("https://cdn.example/a.mp4"), "https://cdn.example/a.mp4");

  const registry = new AdapterRegistry();
  let registered = true;
  try {
    registerAllAdapters(registry);
  } catch {
    registered = false;
  }
  eq("registry: registerAllAdapters succeeds with no duplicate hostname", registered, true);

  const xAdapters = registry.getAll().filter((a) => a.name === "x-fxtwitter");
  eq("registry: exactly one x-fxtwitter adapter", xAdapters.length, 1);
  eq("registry: x.com hostname is unique", registry.getAll().filter((a) => a.hostname === "x.com").length, 1);

  const xUrls = [
    `https://x.com/NASA/status/${STATUS_ID}`,
    `https://www.x.com/NASA/status/${STATUS_ID}`,
    `https://mobile.x.com/NASA/status/${STATUS_ID}`,
    `https://twitter.com/NASA/status/${STATUS_ID}`,
    `https://www.twitter.com/NASA/status/${STATUS_ID}`,
    `https://mobile.twitter.com/NASA/status/${STATUS_ID}`,
    `https://fxtwitter.com/NASA/status/${STATUS_ID}`,
    `https://www.fxtwitter.com/NASA/status/${STATUS_ID}`,
    `https://fixupx.com/NASA/status/${STATUS_ID}`,
    `https://vxtwitter.com/NASA/status/${STATUS_ID}`,
    `https://x.com/i/status/${STATUS_ID}`,
    `https://x.com/i/web/status/${STATUS_ID}`,
    `https://x.com/NASA/status/${STATUS_ID}/video/1?s=20`,
  ];
  for (const url of xUrls) {
    eq(`registry: resolves ${url} to x-fxtwitter`, registry.resolve(new URL(url))?.name, "x-fxtwitter");
  }

  // ポストURL以外でも対応ホストなら x-fxtwitter が担当し、extract で日本語エラーになる
  eq(
    "registry: profile url on x.com resolves to x-fxtwitter for clear error",
    registry.resolve(new URL("https://x.com/NASA"))?.name,
    "x-fxtwitter",
  );

  // 既存アダプタとの衝突がないこと（全既存ホストで x-fxtwitter が選ばれない）
  const otherAdapters = registry.getAll().filter((a) => a.name !== "x-fxtwitter");
  ok("registry: existing adapters remain registered", otherAdapters.length >= 40);

  let collisions = 0;
  for (const adapter of otherAdapters) {
    const probeUrls = [
      `https://${adapter.hostname}/`,
      `https://${adapter.hostname}/abc123`,
      `https://${adapter.hostname}/user/status/${STATUS_ID}`,
      `https://www.${adapter.hostname}/user/status/${STATUS_ID}`,
    ];
    for (const probe of probeUrls) {
      let parsed: URL;
      try {
        parsed = new URL(probe);
      } catch {
        continue;
      }
      if (xFxtwitterAdapter.matches(parsed)) collisions++;
    }
  }
  eq("registry: x adapter matches none of the existing adapter hosts", collisions, 0);

  const knownNonXHosts = [
    "https://twfiles.com/abc123",
    "https://twitterfile.com/abc123",
    "https://tweetplay.com/abc123",
    `https://video.twimg1.com/user/status/${STATUS_ID}`,
    `https://video.twimg.jp/user/status/${STATUS_ID}`,
    `https://video.twimg.video.jp/user/status/${STATUS_ID}`,
    `https://video.twimgx.com/user/status/${STATUS_ID}`,
    `https://twimgfile.com/abc123`,
    `https://cdn.twimg-album.com/abc123`,
  ];
  for (const url of knownNonXHosts) {
    const resolved = registry.resolve(new URL(url));
    ok(`registry: ${url} is not routed to x-fxtwitter`, resolved?.name !== "x-fxtwitter");
  }

  // 似たドメインのなりすましは無関係
  eq(
    "registry: x.com.evil.com is not x-fxtwitter",
    registry.resolve(new URL(`https://x.com.evil.com/NASA/status/${STATUS_ID}`))?.name !== "x-fxtwitter",
    true,
  );
}

// ---- engine: mode "direct" skips the page HTML fetch ----
{
  const fetched: string[] = [];
  const client = createFxTwitterClient({
    fetchImpl: async (input) => {
      fetched.push(String(input));
      return jsonResponse({ code: 200, status: sampleStatus() });
    },
  });
  const registry = new AdapterRegistry();
  registry.register(createXFxtwitterAdapter({ client }));
  const engine = new ScraperEngine({ registry });

  const result = await engine.scrape(`https://x.com/NASA/status/${STATUS_ID}/video/1?s=20`);
  eq("engine: adapter id", result.adapterId, "x-fxtwitter");
  eq("engine: items length", result.items.length, 1);
  eq("engine: item mediaUrl", result.items[0].mediaUrl, HIGH_MP4);
  eq("engine: only the API is fetched (no page HTML)", fetched.length, 1);
  eq("engine: API url", fetched[0], `https://api.fxtwitter.com/2/status/${STATUS_ID}`);
  eq("engine: resolveDownloadUrl", engine.resolveDownloadUrl(`https://x.com/NASA/status/${STATUS_ID}`, "dest.mp4"), "dest.mp4");

  // ポストURL以外は日本語エラーが engine から投げられる
  const tracker = clientReturning(sampleStatus());
  const registry2 = new AdapterRegistry();
  registry2.register(createXFxtwitterAdapter({ client: tracker.client }));
  const engine2 = new ScraperEngine({ registry: registry2 });
  const error = await expectThrows("engine: profile url throws clear Japanese error", () =>
    engine2.scrape("https://x.com/NASA"),
  );
  eq("engine: profile url message", error?.message, X_STATUS_URL_MESSAGE);
  eq("engine: profile url does not call API", tracker.calls, 0);

  // API エラーも engine からそのまま伝わる
  const failingClient = createFxTwitterClient({
    fetchImpl: async () => jsonResponse({ code: 500, message: "API_FAIL", status: null }, 500),
  });
  const registry3 = new AdapterRegistry();
  registry3.register(createXFxtwitterAdapter({ client: failingClient }));
  const engine3 = new ScraperEngine({ registry: registry3 });
  const apiError = await expectThrows("engine: API error propagates", () =>
    engine3.scrape(`https://x.com/NASA/status/${STATUS_ID}`),
  );
  eq("engine: API error message", apiError?.message, FXTWITTER_RETRY_LATER_MESSAGE);
}

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} x-fxtwitter test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} x-fxtwitter checks passed`);
