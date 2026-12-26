/**
 * Verification script for GoSave adapter issues #77-#82:
 *   #77 cdn.twimg-album.com     (LandPage, 既存)
 *   #78 gogofile.cfd            (MakerPage, 新規)
 *   #79 video.twimg-film.com    (LandPage, 新規)
 *   #80 video.mvfile.com        (LandPage, 新規)
 *   #81 video1.twimg-image.com  (LandPage, 既存)
 *   #82 video.twlmg.jp          (ClipsPage, 新規 / iOS Safari UA)
 *
 * Run: bun src/engine/tests/adapters-77-82.ts
 */

import { AdapterRegistry } from "../registry";
import { ScraperEngine } from "../engine";
import { Fetcher } from "../fetcher";
import type { FetchOptions } from "../fetcher";
import { allAdapters, registerAllAdapters } from "../adapters";
import type { ScrapeDocument, ScraperAdapter } from "../types";

import { cdnTwimgAlbumAdapter } from "../adapters/cdn-twimg-album";
import { gogofileCfdAdapter } from "../adapters/gogofile-cfd";
import { videoTwimgFilmComAdapter } from "../adapters/video-twimg-film-com";
import { videoMvfileComAdapter } from "../adapters/video-mvfile-com";
import { videoTwlmgJpAdapter } from "../adapters/video-twlmg-jp";
import { video1twimgimageComAdapter } from "../adapters/video-twimg1-com";
import { twimgcdnvideyMeAdapter } from "../adapters/cdn-videy-me";
import { videoTwimgJpAdapter } from "../adapters/video-twimg-jp";

const IOS_SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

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

/** fetcher.load() に渡された options を記録し、用意したドキュメントを返す偽Fetcher */
class CapturingFetcher extends Fetcher {
  calls: Array<{ url: string; options: FetchOptions }> = [];

  constructor(private readonly buildDocument: (url: URL) => ScrapeDocument) {
    super();
  }

  override async load(
    url: URL,
    options: FetchOptions = {}
  ): Promise<ScrapeDocument> {
    this.calls.push({ url: url.toString(), options });
    return this.buildDocument(url);
  }
}

function pageDocument(url: URL, html = "", title = "page"): ScrapeDocument {
  return { url: url.toString(), html, title, mode: "fetch" };
}

type FetchHandler = (url: string) => unknown;

/** global fetch を差し替えて、呼ばれた URL を記録し JSON を返す */
async function withFetchStub<T>(
  handler: FetchHandler,
  run: (calls: string[]) => Promise<T>
): Promise<T> {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];

  globalThis.fetch = (async (
    input: string | URL | Request
  ): Promise<Response> => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    calls.push(url);
    const body = handler(url);
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    return await run(calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ---------------------------------------------------------------
// 1. 登録: 重複 hostname で throw しない / 6ホストが1件ずつ
// ---------------------------------------------------------------
const registry = new AdapterRegistry();
let registerError: unknown = null;
try {
  registerAllAdapters(registry);
} catch (e) {
  registerError = e;
}
eq("registerAllAdapters throws nothing", registerError, null);

const hostnames = allAdapters.map((a) => a.hostname);
eq("all adapter hostnames are unique", hostnames.length, new Set(hostnames).size);

const expectedHosts = [
  ["cdn.twimg-album.com", "cdn-twimg-album"],
  ["gogofile.cfd", "gogofile-cfd"],
  ["video.twimg-film.com", "video-twimg-film-com"],
  ["video.mvfile.com", "video-mvfile-com"],
  ["video1.twimg-image.com", "video1-twimg-image-com"],
  ["video.twlmg.jp", "video-twlmg-jp"],
] as const;

for (const [host, name] of expectedHosts) {
  const matches = allAdapters.filter((a) => a.hostname === host);
  eq(`registered once: ${host}`, matches.length, 1);
  eq(`registered name: ${host}`, matches[0]?.name, name);
}

eq(
  "allAdapters keeps existing #77 adapter instance",
  registry.resolve(new URL("https://cdn.twimg-album.com/")) === cdnTwimgAlbumAdapter,
  true
);
eq(
  "allAdapters keeps existing #81 adapter instance",
  registry.resolve(new URL("https://video1.twimg-image.com/")) === video1twimgimageComAdapter,
  true
);

// ---------------------------------------------------------------
// 2. resolve(): 6ホスト + www. (LandPage / ClipsPage) が正しいアダプタに解決
// ---------------------------------------------------------------
const resolveCases: Array<{
  url: string;
  name: string;
  hostname: string;
  adapter: ScraperAdapter;
}> = [
  {
    url: "https://cdn.twimg-album.com/abc123",
    name: "cdn-twimg-album",
    hostname: "cdn.twimg-album.com",
    adapter: cdnTwimgAlbumAdapter,
  },
  {
    url: "https://www.cdn.twimg-album.com/abc123",
    name: "cdn-twimg-album",
    hostname: "cdn.twimg-album.com",
    adapter: cdnTwimgAlbumAdapter,
  },
  {
    url: "https://gogofile.cfd/",
    name: "gogofile-cfd",
    hostname: "gogofile.cfd",
    adapter: gogofileCfdAdapter,
  },
  {
    url: "https://video.twimg-film.com/abc123",
    name: "video-twimg-film-com",
    hostname: "video.twimg-film.com",
    adapter: videoTwimgFilmComAdapter,
  },
  {
    url: "https://www.video.twimg-film.com/abc123",
    name: "video-twimg-film-com",
    hostname: "video.twimg-film.com",
    adapter: videoTwimgFilmComAdapter,
  },
  {
    url: "https://video.mvfile.com/abc123",
    name: "video-mvfile-com",
    hostname: "video.mvfile.com",
    adapter: videoMvfileComAdapter,
  },
  {
    url: "https://www.video.mvfile.com/abc123",
    name: "video-mvfile-com",
    hostname: "video.mvfile.com",
    adapter: videoMvfileComAdapter,
  },
  {
    url: "https://video1.twimg-image.com/abc123",
    name: "video1-twimg-image-com",
    hostname: "video1.twimg-image.com",
    adapter: video1twimgimageComAdapter,
  },
  {
    url: "https://www.video1.twimg-image.com/abc123",
    name: "video1-twimg-image-com",
    hostname: "video1.twimg-image.com",
    adapter: video1twimgimageComAdapter,
  },
  {
    url: "https://video.twlmg.jp/",
    name: "video-twlmg-jp",
    hostname: "video.twlmg.jp",
    adapter: videoTwlmgJpAdapter,
  },
  {
    url: "https://www.video.twlmg.jp/",
    name: "video-twlmg-jp",
    hostname: "video.twlmg.jp",
    adapter: videoTwlmgJpAdapter,
  },
];

for (const c of resolveCases) {
  const adapter = registry.resolve(new URL(c.url));
  eq(`resolve name: ${c.url}`, adapter?.name, c.name);
  eq(`resolve hostname: ${c.url}`, adapter?.hostname, c.hostname);
  eq(`resolve mode: ${c.url}`, adapter?.mode, "fetch");
  eq(`resolve instance: ${c.url}`, adapter === c.adapter, true);
}

// MakerPage は既存 gogofile.lol と同じく www. なしの完全一致のみ（挙動を揃える）
eq(
  "maker-page: www.gogofile.cfd is not matched (same as gogofile.lol)",
  registry.resolve(new URL("https://www.gogofile.cfd/")),
  undefined
);
eq(
  "maker-page: www.gogofile.lol is not matched",
  registry.resolve(new URL("https://www.gogofile.lol/")),
  undefined
);

// ---------------------------------------------------------------
// 3. 綴り: video.twlmg.jp (l) と video.twimg.jp (i) を取り違えない
// ---------------------------------------------------------------
const twimgJp = registry.resolve(new URL("https://video.twimg.jp/"));
eq("video.twimg.jp resolves to video-twimg-jp", twimgJp?.name, "video-twimg-jp");
eq(
  "www.video.twimg.jp resolves to video-twimg-jp",
  registry.resolve(new URL("https://www.video.twimg.jp/"))?.name,
  "video-twimg-jp"
);
eq(
  "video.twlmg.jp does not match video-twimg-jp adapter",
  videoTwimgJpAdapter.matches(new URL("https://video.twlmg.jp/")),
  false
);
eq(
  "video.twimg.jp does not match video-twlmg-jp adapter",
  videoTwlmgJpAdapter.matches(new URL("https://video.twimg.jp/")),
  false
);
eq("video-twimg-jp (fm-page) has no UA header override", videoTwimgJpAdapter.headers, undefined);
ok(
  "video-twimg-jp is fm-page (not ClipsPage)",
  typeof twimgJp?.extract === "function" && twimgJp?.headers === undefined
);

// ---------------------------------------------------------------
// 4. #82 UA: ClipsPage アダプタは iOS Safari 17.0 UA を持ち、
//    ScraperEngine が fetcher.load() にそのUAを渡す (fetchOptions.headers を上書き)
// ---------------------------------------------------------------
eq("video-twlmg-jp headers", videoTwlmgJpAdapter.headers, {
  "User-Agent": IOS_SAFARI_UA,
});
eq("twimg-cdn-videy-me headers (existing ClipsPage)", twimgcdnvideyMeAdapter.headers, {
  "User-Agent": IOS_SAFARI_UA,
});
eq(
  "video-twlmg-jp headers only contain capital User-Agent (no lowercase duplicate)",
  Object.keys(videoTwlmgJpAdapter.headers ?? {}),
  ["User-Agent"]
);
ok("UA contains iPhone", IOS_SAFARI_UA.includes("iPhone"));
ok("UA contains Safari", IOS_SAFARI_UA.includes("Safari/604.1"));
ok("UA contains Version/17.0", IOS_SAFARI_UA.includes("Version/17.0"));
ok("UA is not the generic Mozilla/5.0", (IOS_SAFARI_UA as string) !== "Mozilla/5.0");

const clipsHtml =
  '<html><head><title>twlmg clips</title></head><body><script>' +
  'const clips=[["?asset=aaa111",[1,2,3],"?asset=poster999"],["?asset=bbb222",[4,5,6]]];' +
  "</script></body></html>";

const clipsFetcher = new CapturingFetcher((url) => pageDocument(url, clipsHtml, "twlmg clips"));
const engineWithOverride = new ScraperEngine({
  registry,
  fetcher: clipsFetcher,
  fetchOptions: { headers: { "User-Agent": "Mozilla/5.0 (caller override)" } },
});

const clipsResult = await engineWithOverride.scrape("https://video.twlmg.jp/");

eq("clips engine: adapter id", clipsResult.adapterId, "video-twlmg-jp");
eq("clips engine: fetcher called once", clipsFetcher.calls.length, 1);
eq("clips engine: fetcher url", clipsFetcher.calls[0].url, "https://video.twlmg.jp/");
eq(
  "clips engine: adapter iOS Safari UA overrides fetchOptions User-Agent",
  clipsFetcher.calls[0].options.headers?.["User-Agent"],
  IOS_SAFARI_UA
);
eq(
  "clips engine: merged headers have a single User-Agent key",
  Object.keys(clipsFetcher.calls[0].options.headers ?? {}).filter(
    (k) => k.toLowerCase() === "user-agent"
  ),
  ["User-Agent"]
);
eq("clips engine: items length", clipsResult.items.length, 2);
eq("clips engine: item0 id", clipsResult.items[0].id, "aaa111");
eq("clips engine: item0 title", clipsResult.items[0].title, "twlmg clips #1");
eq(
  "clips engine: item0 mediaUrl",
  clipsResult.items[0].mediaUrl,
  "https://video.twlmg.jp/?asset=aaa111"
);
eq(
  "clips engine: item0 image",
  clipsResult.items[0].image,
  "https://video.twlmg.jp/?asset=poster999"
);
eq("clips engine: item1 id", clipsResult.items[1].id, "bbb222");
eq(
  "clips engine: item1 mediaUrl",
  clipsResult.items[1].mediaUrl,
  "https://video.twlmg.jp/?asset=bbb222"
);
eq(
  "clips engine: item1 image is undefined (no poster)",
  clipsResult.items[1].image,
  undefined
);

// fetchOptions.headers が無くても UA は付く
const clipsFetcher2 = new CapturingFetcher((url) => pageDocument(url, clipsHtml, "twlmg clips"));
const engineNoOptions = new ScraperEngine({ registry, fetcher: clipsFetcher2 });
await engineNoOptions.scrape("https://www.video.twlmg.jp/");
eq(
  "clips engine (no fetchOptions): UA still set",
  clipsFetcher2.calls[0].options.headers?.["User-Agent"],
  IOS_SAFARI_UA
);
eq("clips engine (www): fetcher url", clipsFetcher2.calls[0].url, "https://www.video.twlmg.jp/");

// 既存 ClipsPage (twimg.cdn-videy.me) も同じUAで上書きされる
const videyFetcher = new CapturingFetcher((url) => pageDocument(url, clipsHtml, "twlmg clips"));
const videyEngine = new ScraperEngine({
  registry,
  fetcher: videyFetcher,
  fetchOptions: { headers: { "User-Agent": "Mozilla/5.0 (caller override)" } },
});
const videyResult = await videyEngine.scrape("https://twimg.cdn-videy.me/");
eq("videy engine: adapter id", videyResult.adapterId, "twimg-cdn-videy-me");
eq(
  "videy engine: UA override",
  videyFetcher.calls[0].options.headers?.["User-Agent"],
  IOS_SAFARI_UA
);

// Fetcher.load() 自体が既定の Mozilla/5.0 を UA で上書きする
const originalFetch = globalThis.fetch;
let fetcherHeaders: Record<string, string> | undefined;
globalThis.fetch = (async (
  _input: string | URL | Request,
  init?: RequestInit
): Promise<Response> => {
  fetcherHeaders = init?.headers as Record<string, string>;
  return new Response("<html><head><title>ok</title></head><body></body></html>", {
    status: 200,
  });
}) as typeof fetch;
try {
  const fetcher = new Fetcher();
  await fetcher.load(new URL("https://video.twlmg.jp/"), {
    headers: { "User-Agent": IOS_SAFARI_UA },
  });
  eq("fetcher: options UA overrides default Mozilla/5.0", fetcherHeaders?.["User-Agent"], IOS_SAFARI_UA);

  await fetcher.load(new URL("https://video.twlmg.jp/"));
  eq("fetcher: default UA without options is Mozilla/5.0", fetcherHeaders?.["User-Agent"], "Mozilla/5.0");
} finally {
  globalThis.fetch = originalFetch;
}

// ---------------------------------------------------------------
// 5. LandPage 4件 (cdn-twimg-album / video-twimg-film-com / video-mvfile-com / video1-twimg-image-com)
// ---------------------------------------------------------------
const LAND_PAGE_API = "https://rwzugqnp.fun800.click";

function landInfoResponse(externalLinks: string, folderId: string): unknown {
  return {
    code: 0,
    msg: "ok",
    data: {
      info: {
        netDiskInfo: {
          name: "folder",
          isFolder: true,
          length: "",
          fileSize: 0,
          mimeType: null,
          landingPage: externalLinks,
          childrenFileNum: 1,
          totalFileNum: 1,
          clickCount: 0,
          coverImage: null,
          fileUrl: null,
          originUrl: null,
          directoryPath: null,
          guid: null,
          previewUrl: null,
          isRemote: false,
          isRemoteDownload: false,
          createTime: 1,
        },
        folderName: "folder",
        extraInfo: { externalLinks: folderId },
      },
    },
  };
}

function landListResponse(): unknown {
  return {
    code: 0,
    msg: "ok",
    data: {
      list: [
        {
          id: "file-1",
          name: "sample.mp4",
          isFolder: false,
          length: "1:00",
          fileSize: 12345,
          landingPage: "lp1",
          coverImage: "https://cdn.example/cover.jpg",
          createTime: 1,
          previewUrl: null,
          m3u8Url: "https://cdn.example/x.m3u8",
        },
      ],
      total: 1,
    },
  };
}

const landPageCases: Array<{ hostname: string; name: string; adapter: ScraperAdapter }> = [
  { hostname: "cdn.twimg-album.com", name: "cdn-twimg-album", adapter: cdnTwimgAlbumAdapter },
  { hostname: "video.twimg-film.com", name: "video-twimg-film-com", adapter: videoTwimgFilmComAdapter },
  { hostname: "video.mvfile.com", name: "video-mvfile-com", adapter: videoMvfileComAdapter },
  { hostname: "video1.twimg-image.com", name: "video1-twimg-image-com", adapter: video1twimgimageComAdapter },
];

for (const c of landPageCases) {
  await withFetchStub(
    (rawUrl) => {
      const api = new URL(rawUrl);
      if (api.pathname.endsWith("/getInfo")) return landInfoResponse("ext123", "folder1");
      return landListResponse();
    },
    async (calls) => {
      const fetcher = new CapturingFetcher((url) => pageDocument(url));
      const engine = new ScraperEngine({ registry, fetcher });
      const pageUrl = `https://${c.hostname}/ext123`;
      const result = await engine.scrape(pageUrl);

      eq(`land-page ${c.name}: adapter id`, result.adapterId, c.name);
      eq(`land-page ${c.name}: fetcher called once (page HTML)`, fetcher.calls.length, 1);
      eq(`land-page ${c.name}: fetcher url`, fetcher.calls[0].url, pageUrl);

      const infoUrl = new URL(calls[0]);
      eq(`land-page ${c.name}: api origin`, infoUrl.origin, LAND_PAGE_API);
      eq(`land-page ${c.name}: getInfo endpoint`, infoUrl.pathname, "/app-api/flow/land-page/getInfo");
      eq(`land-page ${c.name}: getInfo externalLinks`, infoUrl.searchParams.get("externalLinks"), "ext123");
      eq(`land-page ${c.name}: getInfo domain`, infoUrl.searchParams.get("domain"), c.hostname);

      const listUrl = new URL(calls[1]);
      eq(`land-page ${c.name}: list endpoint`, listUrl.pathname, "/app-api/flow/land-page/list_by_links_page");
      eq(`land-page ${c.name}: list externalLinks is folder id`, listUrl.searchParams.get("externalLinks"), "folder1");
      eq(`land-page ${c.name}: list domain`, listUrl.searchParams.get("domain"), c.hostname);

      eq(`land-page ${c.name}: items length`, result.items.length, 1);
      eq(`land-page ${c.name}: item title`, result.items[0].title, "sample.mp4");
      eq(`land-page ${c.name}: item pageUrl uses page host origin`, result.items[0].pageUrl, `https://${c.hostname}/lp1`);
      eq(`land-page ${c.name}: item mediaUrl`, result.items[0].mediaUrl, "https://cdn.example/x.m3u8");
      eq(`land-page ${c.name}: item image`, result.items[0].image, "https://cdn.example/cover.jpg");
      eq(
        `land-page ${c.name}: resolveDownloadUrl returns destination`,
        c.adapter.resolveDownloadUrl("https://cdn.example/raw.mp4"),
        "https://cdn.example/raw.mp4"
      );
    }
  );
}

// LandPage は mode "fetch" で UA ヘッダを上書きしない
for (const c of landPageCases) {
  eq(`land-page ${c.name}: no headers override`, c.adapter.headers, undefined);
  eq(`land-page ${c.name}: matches www.`, c.adapter.matches(new URL(`https://www.${c.hostname}/x`)), true);
  eq(`land-page ${c.name}: matches bare`, c.adapter.matches(new URL(`https://${c.hostname}/x`)), true);
}

// ---------------------------------------------------------------
// 6. #78 MakerPage: gogofile.cfd
// ---------------------------------------------------------------
const MAKER_HTML =
  '<html><head><title>gogofile.cfd</title></head><body><script>' +
  "window.MAKER_PAGE = " +
  JSON.stringify({
    title: "gogofile",
    description: "desc",
    createdAt: "2026-12-26",
    items: [
      {
        name: "clip.mp4",
        size: "10.5 MB",
        createdAt: "2026-12-26 10:00",
        thumbnail: "https://gogofile.cfd/thumb.jpg",
        destination: "https://gogofile.cfd/d/abc",
      },
    ],
    importDestination: "",
  }) +
  ";</script></body></html>";

const makerFetcher = new CapturingFetcher((url) => pageDocument(url, MAKER_HTML));
const makerEngine = new ScraperEngine({ registry, fetcher: makerFetcher });
const makerResult = await makerEngine.scrape("https://gogofile.cfd/");

eq("maker engine: adapter id", makerResult.adapterId, "gogofile-cfd");
eq("maker engine: fetcher called once", makerFetcher.calls.length, 1);
eq("maker engine: fetcher url", makerFetcher.calls[0].url, "https://gogofile.cfd/");
eq("maker engine: fetcher has no extra headers", makerFetcher.calls[0].options.headers, {});
eq("maker engine: items length", makerResult.items.length, 1);
eq("maker engine: item id", makerResult.items[0].id, "2026-12-26-0");
eq("maker engine: item title", makerResult.items[0].title, "clip.mp4");
eq("maker engine: item pageUrl", makerResult.items[0].pageUrl, "https://gogofile.cfd/d/abc");
eq(
  "maker engine: item mediaUrl has download=1",
  makerResult.items[0].mediaUrl,
  "https://gogofile.cfd/d/abc?download=1"
);
eq("maker engine: item image", makerResult.items[0].image, "https://gogofile.cfd/thumb.jpg");
eq("maker engine: item publishedAt", makerResult.items[0].publishedAt, "2026-12-26 10:00");
eq("maker engine: item description", makerResult.items[0].description, "10.5 MB");
eq(
  "maker: resolveDownloadUrl keeps existing query and adds download=1",
  gogofileCfdAdapter.resolveDownloadUrl("https://gogofile.cfd/d/abc?x=1"),
  "https://gogofile.cfd/d/abc?x=1&download=1"
);
eq("maker: mode is fetch", gogofileCfdAdapter.mode, "fetch");
eq("maker: matches gogofile.cfd", gogofileCfdAdapter.matches(new URL("https://gogofile.cfd/")), true);
eq("maker: does not match www.gogofile.cfd", gogofileCfdAdapter.matches(new URL("https://www.gogofile.cfd/")), false);

// ---------------------------------------------------------------
// summary
// ---------------------------------------------------------------
if (failures.length > 0) {
  console.error(`\n${failures.length} adapters-77-82 test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} adapters-77-82 checks passed`);
