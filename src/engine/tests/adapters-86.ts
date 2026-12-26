/**
 * Verification script for GoSave adapter issue #86:
 *   #86 cdn.twimgjp.com (LandPage, 新規)
 *
 * Run: bun src/engine/tests/adapters-86.ts
 */

import { AdapterRegistry } from "../registry";
import { ScraperEngine } from "../engine";
import { Fetcher } from "../fetcher";
import type { FetchOptions } from "../fetcher";
import { allAdapters, registerAllAdapters } from "../adapters";
import type { ScrapeDocument } from "../types";

import { cdnTwimgjpComAdapter } from "../adapters/cdn-twimgjp-com";
import { cdnTwimgAlbumAdapter } from "../adapters/cdn-twimg-album";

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

function pageDocument(url: URL): ScrapeDocument {
  return { url: url.toString(), html: "", title: "page", mode: "fetch" };
}

type FetchHandler = (url: string) => unknown;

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
// 1. アダプタ定義 (#86: cdn.twimgjp.com / LandPage)
// ---------------------------------------------------------------
eq("hostname", cdnTwimgjpComAdapter.hostname, "cdn.twimgjp.com");
eq("name", cdnTwimgjpComAdapter.name, "cdn-twimgjp-com");
eq("mode", cdnTwimgjpComAdapter.mode, "fetch");
eq("headers override is undefined", cdnTwimgjpComAdapter.headers, undefined);

// ---------------------------------------------------------------
// 2. matches(): 完全一致・www.・似ているが違うホスト
// ---------------------------------------------------------------
eq(
  "matches bare hostname",
  cdnTwimgjpComAdapter.matches(new URL("https://cdn.twimgjp.com/")),
  true
);
eq(
  "matches www.",
  cdnTwimgjpComAdapter.matches(new URL("https://www.cdn.twimgjp.com/abc123")),
  true
);
eq(
  "matches hostname with path and query",
  cdnTwimgjpComAdapter.matches(
    new URL("https://cdn.twimgjp.com/abc123?x=1#top")
  ),
  true
);

const nonMatches = [
  "https://cdn.twimgjp.com.evil.example/abc123",
  "https://evilcdn.twimgjp.com/abc123",
  "https://twimgjp.com/abc123",
  "https://cdn.twimgjp.co/abc123",
  "https://video.twimgjp.com/abc123",
  "https://cdn.twimg-album.com/abc123",
  "https://www.cdn.twimg-album.com/abc123",
  "https://cdn-twimgjp.com/abc123",
  "https://cdn.twimgjp.com@evil.example/abc123",
];

for (const url of nonMatches) {
  eq(
    `does not match lookalike: ${url}`,
    cdnTwimgjpComAdapter.matches(new URL(url)),
    false
  );
}

// ---------------------------------------------------------------
// 3. resolveDownloadUrl(): destination をそのまま返す
// ---------------------------------------------------------------
eq(
  "resolveDownloadUrl returns destination",
  cdnTwimgjpComAdapter.resolveDownloadUrl("https://cdn.example/raw.mp4"),
  "https://cdn.example/raw.mp4"
);
eq(
  "resolveDownloadUrl keeps query string",
  cdnTwimgjpComAdapter.resolveDownloadUrl(
    "https://cdn.example/raw.mp4?token=abc&expires=123"
  ),
  "https://cdn.example/raw.mp4?token=abc&expires=123"
);

// ---------------------------------------------------------------
// 4. 登録: 重複なし・1件だけ・レジストリ解決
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

const registered = allAdapters.filter((a) => a.hostname === "cdn.twimgjp.com");
eq("registered once: cdn.twimgjp.com", registered.length, 1);
eq("registered name: cdn.twimgjp.com", registered[0]?.name, "cdn-twimgjp-com");
eq(
  "registered instance is cdnTwimgjpComAdapter",
  registered[0] === cdnTwimgjpComAdapter,
  true
);

eq(
  "registry resolves bare hostname",
  registry.resolve(new URL("https://cdn.twimgjp.com/abc123")) ===
    cdnTwimgjpComAdapter,
  true
);
eq(
  "registry resolves www.",
  registry.resolve(new URL("https://www.cdn.twimgjp.com/abc123")) ===
    cdnTwimgjpComAdapter,
  true
);

for (const url of [
  "https://cdn.twimgjp.com.evil.example/abc123",
  "https://evilcdn.twimgjp.com/abc123",
  "https://twimgjp.com/abc123",
  "https://cdn.twimgjp.co/abc123",
  "https://video.twimgjp.com/abc123",
]) {
  eq(
    `registry does not resolve lookalike: ${url}`,
    registry.resolve(new URL(url)),
    undefined
  );
}

// 既存の cdn.twimg-album.com (#77) は別アダプタのまま
eq(
  "cdn.twimg-album.com still resolves to cdn-twimg-album",
  registry.resolve(new URL("https://cdn.twimg-album.com/abc123")) ===
    cdnTwimgAlbumAdapter,
  true
);
eq(
  "cdn.twimg-album.com is not resolved to cdn-twimgjp-com",
  registry.resolve(new URL("https://cdn.twimg-album.com/abc123")) ===
    cdnTwimgjpComAdapter,
  false
);

// ---------------------------------------------------------------
// 5. LandPage API: apiBase と domain が #86 の値で呼ばれる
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

await withFetchStub(
  (rawUrl) => {
    const api = new URL(rawUrl);
    if (api.pathname.endsWith("/getInfo")) {
      return landInfoResponse("ext123", "folder1");
    }
    return landListResponse();
  },
  async (calls) => {
    const fetcher = new CapturingFetcher((url) => pageDocument(url));
    const engine = new ScraperEngine({ registry, fetcher });
    const pageUrl = "https://cdn.twimgjp.com/ext123";
    const result = await engine.scrape(pageUrl);

    eq("land-page: adapter id", result.adapterId, "cdn-twimgjp-com");
    eq("land-page: fetcher called once (page HTML)", fetcher.calls.length, 1);
    eq("land-page: fetcher url", fetcher.calls[0].url, pageUrl);

    const infoUrl = new URL(calls[0]);
    eq("land-page: api origin", infoUrl.origin, LAND_PAGE_API);
    eq(
      "land-page: getInfo endpoint",
      infoUrl.pathname,
      "/app-api/flow/land-page/getInfo"
    );
    eq(
      "land-page: getInfo externalLinks",
      infoUrl.searchParams.get("externalLinks"),
      "ext123"
    );
    eq(
      "land-page: getInfo domain",
      infoUrl.searchParams.get("domain"),
      "cdn.twimgjp.com"
    );

    const listUrl = new URL(calls[1]);
    eq(
      "land-page: list endpoint",
      listUrl.pathname,
      "/app-api/flow/land-page/list_by_links_page"
    );
    eq(
      "land-page: list externalLinks is folder id",
      listUrl.searchParams.get("externalLinks"),
      "folder1"
    );
    eq(
      "land-page: list domain",
      listUrl.searchParams.get("domain"),
      "cdn.twimgjp.com"
    );

    eq("land-page: items length", result.items.length, 1);
    eq("land-page: item title", result.items[0].title, "sample.mp4");
    eq(
      "land-page: item pageUrl uses page host origin",
      result.items[0].pageUrl,
      "https://cdn.twimgjp.com/lp1"
    );
    eq(
      "land-page: item mediaUrl",
      result.items[0].mediaUrl,
      "https://cdn.example/x.m3u8"
    );
    eq(
      "land-page: item image",
      result.items[0].image,
      "https://cdn.example/cover.jpg"
    );
  }
);

// ---------------------------------------------------------------
// summary
// ---------------------------------------------------------------
if (failures.length > 0) {
  console.error(`\n${failures.length} adapters-86 test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} adapters-86 checks passed`);
