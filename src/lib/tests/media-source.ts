/**
 * Verification script for lazy media resolution (mediaSource) wiring.
 *
 * Run: bun src/lib/tests/media-source.ts
 */

import type { ScrapedItem } from "../../engine/types";
import { createEcloudClient } from "../../engine/clients/ecloud";
import { createLinkexClient, LinkexApiError } from "../../engine/clients/linkex";
import {
  buildDownloadFilename,
  getVideoExtensionFromName,
  getVideoExtensionFromUrl,
  sanitizeMediaFilename,
  stripVideoExtensionFromName,
} from "../../engine/media-filename";
import { resolveItemMedia, resolveMediaSource } from "../media-resolver";
import {
  getMediaIdentity,
  getMediaSourceKey,
  getPlaybackItemKey,
  hasDirectMediaUrl,
  hasResolvableMedia,
  isLocalMediaUrl,
  isUsableMediaSource,
} from "../media-source-rules";
import {
  classifyItemShareSource,
  getActiveDownloadUrls,
  planHomeDownload,
  planHomeShare,
} from "../multi-select";
import { createHomeShareTargets } from "../multi-share-rules";
import {
  getShareVideoExtension,
  getShareVideoFilename,
} from "../share-filename";
import {
  filterPlayableItems,
  hasPlayableMedia,
} from "../swipe-navigation";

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

function item(overrides: Partial<ScrapedItem> = {}): ScrapedItem {
  return {
    id: "item-1",
    title: "動画1",
    pageUrl: "https://www.linkex.io/f/share-token",
    ...overrides,
  };
}

const linkexSource = {
  provider: "linkex" as const,
  shareToken: "share-token",
  fileId: "v1",
};

const linkexItem = item({
  id: "v1",
  title: "Test / 076452879183.mov",
  mediaUrl: undefined,
  image: "https://file.getvideo.tools/pool/pub/x/1?x-oss-process=video/snapshot",
  mediaSource: linkexSource,
});

// ---- media-source-rules ----
eq("usable source: valid", isUsableMediaSource(linkexSource), true);
eq("usable source: missing fileId", isUsableMediaSource({ provider: "linkex", shareToken: "t", fileId: "" }), false);
eq("usable source: wrong provider", isUsableMediaSource({ provider: "other", shareToken: "t", fileId: "f" }), false);
eq("usable source: null", isUsableMediaSource(null), false);
eq("direct url: yes", hasDirectMediaUrl({ mediaUrl: "https://x/v.mp4" }), true);
eq("direct url: blank", hasDirectMediaUrl({ mediaUrl: "   " }), false);
eq("resolvable: direct url", hasResolvableMedia(item({ mediaUrl: "https://x/v.mp4" })), true);
eq("resolvable: mediaSource only", hasResolvableMedia({ mediaSource: linkexSource }), true);
eq("resolvable: neither", hasResolvableMedia(item()), false);
eq("resolvable: blank url no source", hasResolvableMedia(item({ mediaUrl: "" })), false);
eq("source key", getMediaSourceKey(linkexSource), "linkex:share-token:v1");
eq("identity: prefers mediaSource", getMediaIdentity({ mediaUrl: "https://stale", mediaSource: linkexSource }), "linkex:share-token:v1");
eq("identity: mediaUrl", getMediaIdentity(item({ mediaUrl: "https://x/a.mp4" })), "https://x/a.mp4");
eq("identity: none", getMediaIdentity(item()), null);
eq("playback key: linkex", getPlaybackItemKey(linkexItem), "v1:linkex:share-token:v1");
eq("playback key: direct", getPlaybackItemKey(item({ id: "a", mediaUrl: "https://x/a.mp4" })), "a:https://x/a.mp4");
eq("local url: file", isLocalMediaUrl("file:///tmp/a.mp4"), true);
eq("local url: https", isLocalMediaUrl("https://x/a.mp4"), false);
eq("local url: undefined", isLocalMediaUrl(undefined), false);

// ---- media-resolver (mock fetch; no real network) ----
{
  const requested: string[] = [];
  let seq = 0;
  const client = createLinkexClient({
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      requested.push(url.toString());
      seq += 1;
      return new Response(
        JSON.stringify({
          code: 0,
          message: "OK",
          data: {
            file: {
              id: url.searchParams.get("file_id"),
              type: "video",
              name: "076452879183.mov",
              url: `https://file.getvideo.tools/pool/pub/x/10452969?uid=1&ip=2.3.4.5&auth_key=${seq}`,
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  const first = await resolveMediaSource(linkexSource, { linkexClient: client });
  const second = await resolveMediaSource(linkexSource, { linkexClient: client });
  eq("resolver: resolves direct url", first.endsWith("auth_key=1"), true);
  eq("resolver: resolves freshly on every call", second.endsWith("auth_key=2"), true);
  eq("resolver: called file/get each time", requested.length, 2);
  eq(
    "resolver: file/get carries token and file id",
    requested[0].includes("share_token=share-token") && requested[0].includes("file_id=v1"),
    true,
  );

  const resolvedItem = await resolveItemMedia(
    { mediaUrl: undefined, mediaSource: linkexSource, mediaHeaders: { Referer: "https://www.linkex.io/" } },
    { linkexClient: client },
  );
  eq("resolver: item url", resolvedItem?.url.endsWith("auth_key=3"), true);
  eq("resolver: item headers kept", resolvedItem?.headers, { Referer: "https://www.linkex.io/" });

  const direct = await resolveItemMedia({ mediaUrl: "https://x/a.mp4", mediaHeaders: { A: "b" } }, { linkexClient: client });
  eq("resolver: direct url used as-is", direct, { url: "https://x/a.mp4", headers: { A: "b" } });
  eq("resolver: direct url does not call API", requested.length, 3);
  eq("resolver: neither returns null", await resolveItemMedia({}), null);

  // mediaSource があれば古い mediaUrl を無視して再解決する
  const refreshed = await resolveItemMedia(
    { mediaUrl: "https://file.getvideo.tools/pool/pub/x/1?auth_key=stale", mediaSource: linkexSource },
    { linkexClient: client },
  );
  eq("resolver: stale mediaUrl is not reused when mediaSource exists", refreshed?.url.endsWith("auth_key=4"), true);

  // エラーは日本語メッセージのまま伝わる
  const failing = createLinkexClient({
    fetchImpl: async () =>
      new Response(JSON.stringify({ code: 400002, message: "Header X-LinkInflu-App unspecified" }), { status: 200 }),
  });
  try {
    await resolveItemMedia({ mediaSource: linkexSource }, { linkexClient: failing });
    failures.push("resolver: error expected");
    console.error("FAIL resolver: error expected");
  } catch (error) {
    eq("resolver: LinkexApiError propagates", error instanceof LinkexApiError, true);
    eq("resolver: Japanese error message", (error as Error).message.includes("取得できませんでした"), true);
  }

  const emptyUrl = createLinkexClient({
    fetchImpl: async () =>
      new Response(JSON.stringify({ code: 0, message: "OK", data: { file: { id: "v1", url: "" } } }), { status: 200 }),
  });
  try {
    await resolveMediaSource(linkexSource, { linkexClient: emptyUrl });
    failures.push("resolver: empty url error expected");
    console.error("FAIL resolver: empty url error expected");
  } catch (error) {
    eq("resolver: empty file url error", (error as Error).message.includes("動画URLを取得できませんでした"), true);
  }
}

// ---- swipe-navigation: Linkex items are playable ----
eq("playable: linkex mediaSource", hasPlayableMedia(linkexItem), true);
eq("playable: direct url still true", hasPlayableMedia(item({ mediaUrl: "https://x/v.mp4" })), true);
eq("playable: nothing false", hasPlayableMedia(item()), false);
{
  const mixed = [
    item({ id: "direct", mediaUrl: "https://x/a.mp4" }),
    item({ id: "photo", image: "https://x/p.jpg" }),
    item({ id: "lx", mediaSource: linkexSource }),
    item({ id: "broken", mediaSource: { provider: "linkex", shareToken: "", fileId: "" } as never }),
  ];
  eq(
    "filterPlayableItems: keeps direct and linkex in order",
    filterPlayableItems(mixed).map((entry) => entry.id),
    ["direct", "lx"],
  );
}

// ---- multi-select: share / download planning ----
eq("classify item: linkex is remote", classifyItemShareSource({ mediaUrl: undefined, mediaSource: linkexSource }), "remote");
eq("classify item: direct remote", classifyItemShareSource({ mediaUrl: "https://x/a.mp4" }), "remote");
eq("classify item: local", classifyItemShareSource({ mediaUrl: "file:///a.mp4" }), "local");
eq("classify item: none", classifyItemShareSource({}), "none");

{
  const items = [linkexItem, item({ id: "plain", mediaUrl: "https://x/p.mp4" }), item({ id: "noselect", mediaUrl: "https://x/n.mp4" })];
  const plan = planHomeShare(items, new Set(["v1", "plain"]));
  eq("planHomeShare: linkex item included", plan.jobs.map((job) => job.item.id), ["v1", "plain"]);
  eq("planHomeShare: kinds", plan.jobs.map((job) => job.kind), ["remote", "remote"]);
  eq("planHomeShare: no skipped", [plan.skippedNoUrl, plan.skippedHls], [0, 0]);
}

{
  const queue = [
    { item: { mediaUrl: undefined, mediaSource: linkexSource }, status: "queued" },
    { item: { mediaUrl: "https://x/active.mp4" }, status: "downloading" },
    { item: { mediaUrl: "https://x/done.mp4" }, status: "completed" },
    { item: { mediaUrl: undefined }, status: "queued" },
    { item: { mediaUrl: "https://x/plain.mp4" }, status: "failed" },
  ];
  const active = getActiveDownloadUrls(queue);
  eq("active urls: includes linkex identity", active.has("linkex:share-token:v1"), true);
  eq("active urls: includes active url", active.has("https://x/active.mp4"), true);
  eq("active urls: excludes completed/failed/empty", [...active].sort(), ["https://x/active.mp4", "linkex:share-token:v1"]);

  const items = [
    linkexItem, // すでにキューにある
    item({ id: "fresh", mediaUrl: "https://x/fresh.mp4" }),
    item({ id: "same-share-other-file", mediaSource: { ...linkexSource, fileId: "v2" } }),
    item({ id: "nothing" }),
  ];
  const plan = planHomeDownload(
    items,
    new Set(["v1", "fresh", "same-share-other-file", "nothing"]),
    active,
  );
  eq("planHomeDownload: targets", plan.targets.map((target) => target.id), ["fresh", "same-share-other-file"]);
  eq("planHomeDownload: skipped already queued", plan.skippedAlreadyQueued, 1);
  eq("planHomeDownload: skipped no url", plan.skippedNoUrl, 1);
}

// ---- multi-share-rules: home share targets ----
{
  const targets = createHomeShareTargets([
    { item: linkexItem, kind: "remote" },
    { item: item({ id: "plain", title: "plain", mediaUrl: "https://x/a.mp4", mediaHeaders: { A: "b" } }), kind: "remote" },
    { item: item({ id: "local", title: "local", mediaUrl: "file:///a.mp4" }), kind: "local" },
  ]);

  eq("share targets: count", targets.length, 3);
  eq(
    "share targets: linkex carries mediaSource only",
    targets[0],
    { kind: "remote", title: linkexItem.title, mediaSource: linkexSource, headers: undefined },
  );
  eq("share targets: linkex target has no mediaUrl", "mediaUrl" in targets[0], false);
  eq(
    "share targets: plain remote unchanged",
    targets[1],
    { kind: "remote", title: "plain", mediaUrl: "https://x/a.mp4", headers: { A: "b" } },
  );
  eq("share targets: local unchanged", targets[2], { kind: "local", title: "local", uri: "file:///a.mp4" });
}

// ---- share filename / extension preservation ----
{
  const directUrlWithQuery =
    "https://file.getvideo.tools/pool/pub/x/10452969?uid=354965843&ip=165.76.253.49&auth_key=1798249178-53c9";
  eq(
    "share filename: extension falls back to title for Linkex direct url",
    getShareVideoFilename(directUrlWithQuery, "Test / 076452879183.mov"),
    "Test _ 076452879183.mov",
  );
  eq(
    "share extension: Linkex direct url + .mov title",
    getShareVideoExtension(directUrlWithQuery, "Test / 076452879183.mov"),
    "mov",
  );
  eq(
    "share extension: Linkex direct url + .mp4 title",
    getShareVideoExtension(directUrlWithQuery, "clip.mp4"),
    "mp4",
  );
  eq(
    "share filename: url extension still wins",
    getShareVideoFilename("https://x/a.mov", "title.mp4"),
    "title.mov",
  );
}

// ---- media-filename helpers (download filename safety) ----
eq("ext: from plain name", getVideoExtensionFromName("076452879183.mov"), "mov");
eq("ext: from folder path title", getVideoExtensionFromName("Test / Sub / deep.MP4"), "mp4");
eq("ext: non-video", getVideoExtensionFromName("photo.jpg"), undefined);
eq("ext: empty", getVideoExtensionFromName(undefined), undefined);
eq("ext: from direct url (no ext)", getVideoExtensionFromUrl("https://file.getvideo.tools/pool/pub/x/10452969?uid=1"), undefined);
eq("ext: from url with ext", getVideoExtensionFromUrl("https://x/a/b.webm?token=1"), "webm");
eq("ext: strip trailing ext", stripVideoExtensionFromName("Test / 076452879183.mov"), "Test / 076452879183");
eq("ext: strip keeps non-video suffix", stripVideoExtensionFromName("clip.final"), "clip.final");
eq("sanitize: replaces slash", sanitizeMediaFilename("Test / 076452879183.mov"), "Test _ 076452879183.mov");
eq("sanitize: blank", sanitizeMediaFilename("   "), "video");

{
  const filename = buildDownloadFilename("Test / Sub / 076452879183.mov", "mov", 1700000000000);
  eq(
    "download filename: no slash and single .mov extension",
    filename,
    "Test _ Sub _ 076452879183_1700000000000.mov",
  );
  eq("download filename: contains no path separator", filename.includes("/"), false);
  eq("download filename: ends with .mov", filename.endsWith(".mov"), true);
  eq(
    "download filename: title without extension",
    buildDownloadFilename("動画1", "mp4", 1700000000000),
    "動画1_1700000000000.mp4",
  );
  eq(
    "download filename: empty title",
    buildDownloadFilename(undefined, "mov", 1700000000000),
    "video_1700000000000.mov",
  );
}

// ---- Ecloud lazy mediaSource (mock fetch; no real network) ----
{
  const ecloudSource = { provider: "ecloud" as const, linkId: "AbC123" };
  const ecloudItem = item({
    id: "VID001",
    title: "clip.mp4",
    mediaUrl: undefined,
    mediaSource: ecloudSource,
  });

  eq("ecloud source: valid", isUsableMediaSource(ecloudSource), true);
  eq("ecloud source: blank linkId", isUsableMediaSource({ provider: "ecloud", linkId: "  " }), false);
  eq("ecloud source: key", getMediaSourceKey(ecloudSource), "ecloud:AbC123");
  eq("ecloud resolvable: mediaSource only", hasResolvableMedia({ mediaSource: ecloudSource }), true);
  eq(
    "ecloud identity: prefers mediaSource",
    getMediaIdentity({ mediaUrl: "https://stale", mediaSource: ecloudSource }),
    "ecloud:AbC123",
  );
  eq("ecloud classify: remote", classifyItemShareSource({ mediaUrl: undefined, mediaSource: ecloudSource }), "remote");
  eq("ecloud playable", hasPlayableMedia(ecloudItem), true);

  let seq = 0;
  const client = createEcloudClient({
    deviceCode: "media-source-test",
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/app_tourist_login")) {
        return new Response(
          JSON.stringify({ code: 0, msg: "", data: { userId: "1", accessToken: "t", expiresTime: Date.now() + 3_600_000 } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      seq += 1;
      return new Response(
        JSON.stringify({
          code: 0,
          msg: "",
          data: {
            netDiskInfo: {
              isFolder: false,
              name: "clip.mp4",
              mimeType: "video/mp4",
              landingPage: "AbC123",
              m3u8Url: `https://cdn.ecloud.website/v${seq}.m3u8`,
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  const first = await resolveMediaSource(ecloudSource, { ecloudClient: client });
  const second = await resolveMediaSource(ecloudSource, { ecloudClient: client });
  eq("ecloud resolver: resolves direct url", first, "https://cdn.ecloud.website/v1.m3u8");
  eq("ecloud resolver: resolves freshly on every call", second, "https://cdn.ecloud.website/v2.m3u8");

  const resolved = await resolveItemMedia(
    { mediaUrl: undefined, mediaSource: ecloudSource, mediaHeaders: { Referer: "https://www.ecloud.website/" } },
    { ecloudClient: client },
  );
  eq("ecloud resolver: item url", resolved?.url, "https://cdn.ecloud.website/v3.m3u8");
  eq("ecloud resolver: item headers kept", resolved?.headers, { Referer: "https://www.ecloud.website/" });

  const queue = [{ item: { mediaUrl: undefined, mediaSource: ecloudSource }, status: "queued" }];
  eq("ecloud active download: uses source key", getActiveDownloadUrls(queue).has("ecloud:AbC123"), true);
}

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} media-source test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} media-source checks passed`);
