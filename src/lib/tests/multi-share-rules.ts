/**
 * Verification script for src/lib/multi-share-rules.ts.
 *
 * Run: bun src/lib/tests/multi-share-rules.ts
 */

import type { ScrapedItem } from "../../engine/types";
import { isMultiShareTempDirName } from "../cache-rules";
import {
  assignRemoteShareFilenames,
  buildShareTempFilename,
  buildShareTempFilenames,
  createHomeShareTargets,
  createMultiShareSessionDirName,
  formatMultiShareProgressDetail,
  getMultiShareProgressTitle,
  isDeletableShareSessionDir,
  sanitizeShareFilename,
  selectShareCleanupUris,
  shouldOpenMultiShareSheet,
  summarizeMultiShareOutcome,
  type MultiShareProgressState,
} from "../multi-share-rules";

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
  eq(name, condition, true);
}

// ----------------------------------------
// createMultiShareSessionDirName
// ----------------------------------------

const fixedDir = createMultiShareSessionDirName(1735000000000, () => 0.5);
eq(
  "createMultiShareSessionDirName: deterministic",
  fixedDir,
  "multi-share-1735000000000-i00000",
);
ok(
  "createMultiShareSessionDirName: passes isMultiShareTempDirName",
  isMultiShareTempDirName(fixedDir),
);
ok(
  "createMultiShareSessionDirName: different random yields different name",
  createMultiShareSessionDirName(1735000000000, () => 0.5) !==
    createMultiShareSessionDirName(1735000000000, () => 0.25),
);
ok(
  "createMultiShareSessionDirName: NaN now falls back to a valid timestamp",
  isMultiShareTempDirName(
    createMultiShareSessionDirName(Number.NaN, () => 0.5),
  ),
);
eq(
  "createMultiShareSessionDirName: throwing random falls back to zeros",
  createMultiShareSessionDirName(1735000000000, () => {
    throw new Error("random failed");
  }),
  "multi-share-1735000000000-000000",
);
eq(
  "createMultiShareSessionDirName: short random is padded",
  createMultiShareSessionDirName(1000, () => 0.1),
  "multi-share-1000-3lllll",
);
eq(
  "createMultiShareSessionDirName: zero random becomes zeros",
  createMultiShareSessionDirName(1000, () => 0),
  "multi-share-1000-000000",
);

// ----------------------------------------
// sanitizeShareFilename / buildShareTempFilename
// ----------------------------------------

eq("sanitizeShareFilename: plain", sanitizeShareFilename("video.mp4"), "video.mp4");
eq(
  "sanitizeShareFilename: strips directory segments",
  sanitizeShareFilename("a/b/c.mp4"),
  "c.mp4",
);
eq(
  "sanitizeShareFilename: unsafe characters",
  sanitizeShareFilename('a:b?c*.mp4'),
  "a_b_c_.mp4",
);
eq("sanitizeShareFilename: empty", sanitizeShareFilename(""), "video.mp4");
eq("sanitizeShareFilename: whitespace only", sanitizeShareFilename("   "), "video.mp4");
eq("sanitizeShareFilename: leading dots", sanitizeShareFilename("..hidden.mp4"), "hidden.mp4");

eq("buildShareTempFilename: index 0", buildShareTempFilename(0, "video.mp4"), "01-video.mp4");
eq("buildShareTempFilename: index 9", buildShareTempFilename(9, "video.mp4"), "10-video.mp4");
eq("buildShareTempFilename: index 99", buildShareTempFilename(99, "video.mp4"), "100-video.mp4");
eq(
  "buildShareTempFilename: negative index clamps to 0",
  buildShareTempFilename(-5, "video.mp4"),
  "01-video.mp4",
);
eq(
  "buildShareTempFilename: NaN index clamps to 0",
  buildShareTempFilename(Number.NaN, "video.mp4"),
  "01-video.mp4",
);
eq(
  "buildShareTempFilename: sanitizes the base name",
  buildShareTempFilename(1, "dir/clip?.mov"),
  "02-clip_.mov",
);

eq(
  "buildShareTempFilenames: duplicate names get distinct indexes",
  buildShareTempFilenames(["video.mp4", "video.mp4", "video.mp4"]),
  ["01-video.mp4", "02-video.mp4", "03-video.mp4"],
);

// 120件すべて同じ名前でも、大文字小文字を区別しないファイルシステムで衝突しない
const manyDuplicates = buildShareTempFilenames(
  Array.from({ length: 120 }, () => "Same Title.mp4"),
);
eq(
  "buildShareTempFilenames: 120 duplicates produce 120 unique names",
  new Set(manyDuplicates.map((name) => name.toLowerCase())).size,
  120,
);

// ----------------------------------------
// assignRemoteShareFilenames
// ----------------------------------------

eq(
  "assignRemoteShareFilenames: same title and url are still distinct",
  assignRemoteShareFilenames([
    { title: "clip", mediaUrl: "https://example.com/video.mp4" },
    { title: "clip", mediaUrl: "https://example.com/video.mp4" },
  ]),
  ["01-clip.mp4", "02-clip.mp4"],
);
eq(
  "assignRemoteShareFilenames: keeps mov extension from url",
  assignRemoteShareFilenames([
    { title: "clip", mediaUrl: "https://example.com/a.mov" },
  ]),
  ["01-clip.mov"],
);
eq(
  "assignRemoteShareFilenames: missing title falls back to url filename",
  assignRemoteShareFilenames([
    { title: "", mediaUrl: "https://example.com/auto.mp4" },
  ]),
  ["01-auto.mp4"],
);

// ----------------------------------------
// selectShareCleanupUris
// ----------------------------------------

const cacheDirUri = "file:///app/cache/";
const sessionDirUri = "file:///app/cache/multi-share-1-abc/";

eq(
  "selectShareCleanupUris: only files inside both session dir and cache",
  selectShareCleanupUris(
    [
      "file:///app/cache/multi-share-1-abc/01-video.mp4",
      "file:///app/cache/multi-share-1-abc/02-video.mp4",
      "file:///app/cache/other.mp4",
      "file:///app/cache/multi-share-1-abc/",
      "file:///app/library/01-video.mp4",
      "file:///app/cache/multi-share-1-abc-other/03-video.mp4",
    ],
    sessionDirUri,
    cacheDirUri,
  ),
  [
    "file:///app/cache/multi-share-1-abc/01-video.mp4",
    "file:///app/cache/multi-share-1-abc/02-video.mp4",
  ],
);
eq(
  "selectShareCleanupUris: cache dir without trailing slash still matches",
  selectShareCleanupUris(
    ["file:///app/cache/multi-share-1-abc/01-video.mp4"],
    "file:///app/cache/multi-share-1-abc/",
    "file:///app/cache",
  ),
  ["file:///app/cache/multi-share-1-abc/01-video.mp4"],
);
eq(
  "selectShareCleanupUris: empty session dir returns nothing",
  selectShareCleanupUris(
    ["file:///app/cache/multi-share-1-abc/01-video.mp4"],
    "",
    cacheDirUri,
  ),
  [],
);
eq(
  "selectShareCleanupUris: empty cache dir returns nothing",
  selectShareCleanupUris(
    ["file:///app/cache/multi-share-1-abc/01-video.mp4"],
    sessionDirUri,
    "",
  ),
  [],
);
eq(
  "selectShareCleanupUris: local library files are never selected",
  selectShareCleanupUris(
    ["file:///app/library/video.mp4", "file:///app/documents/video.mp4"],
    sessionDirUri,
    cacheDirUri,
  ),
  [],
);

// ----------------------------------------
// isDeletableShareSessionDir
// ----------------------------------------

eq(
  "isDeletableShareSessionDir: valid with trailing slash",
  isDeletableShareSessionDir("file:///app/cache/multi-share-1735-abc/", "file:///app/cache/"),
  true,
);
eq(
  "isDeletableShareSessionDir: valid without trailing slash",
  isDeletableShareSessionDir("file:///app/cache/multi-share-1735-abc", "file:///app/cache"),
  true,
);
eq(
  "isDeletableShareSessionDir: hls dir is rejected",
  isDeletableShareSessionDir("file:///app/cache/hls_1_ab/", "file:///app/cache/"),
  false,
);
eq(
  "isDeletableShareSessionDir: outside cache is rejected",
  isDeletableShareSessionDir(
    "file:///app/documents/multi-share-1735-abc/",
    "file:///app/cache/",
  ),
  false,
);
eq(
  "isDeletableShareSessionDir: invalid name is rejected",
  isDeletableShareSessionDir("file:///app/cache/multi-share-bad/", "file:///app/cache/"),
  false,
);
eq(
  "isDeletableShareSessionDir: empty inputs",
  isDeletableShareSessionDir("", "file:///app/cache/"),
  false,
);
eq(
  "isDeletableShareSessionDir: cache root itself is not inside cache",
  isDeletableShareSessionDir("file:///app/cache/", "file:///app/cache/"),
  false,
);

// ----------------------------------------
// shouldOpenMultiShareSheet
// ----------------------------------------

eq("shouldOpenMultiShareSheet: 1", shouldOpenMultiShareSheet(1), true);
eq("shouldOpenMultiShareSheet: 3", shouldOpenMultiShareSheet(3), true);
eq("shouldOpenMultiShareSheet: 0", shouldOpenMultiShareSheet(0), false);
eq("shouldOpenMultiShareSheet: negative", shouldOpenMultiShareSheet(-1), false);
eq("shouldOpenMultiShareSheet: NaN", shouldOpenMultiShareSheet(Number.NaN), false);

// ----------------------------------------
// 進捗表示
// ----------------------------------------

const downloadingProgress: MultiShareProgressState = {
  phase: "downloading",
  current: 2,
  total: 3,
  title: "クリップ",
};
eq("progress title: downloading", getMultiShareProgressTitle(downloadingProgress), "クリップ");
eq(
  "progress detail: downloading",
  formatMultiShareProgressDetail(downloadingProgress),
  "ダウンロード中 2/3",
);
eq(
  "progress detail: clamps overflow",
  formatMultiShareProgressDetail({
    phase: "downloading",
    current: 5,
    total: 3,
    title: "a",
  }),
  "ダウンロード中 3/3",
);
eq(
  "progress detail: clamps negative",
  formatMultiShareProgressDetail({
    phase: "downloading",
    current: -1,
    total: 3,
    title: "a",
  }),
  "ダウンロード中 0/3",
);
eq(
  "progress detail: zero total",
  formatMultiShareProgressDetail({
    phase: "downloading",
    current: 1,
    total: 0,
    title: "a",
  }),
  "ダウンロード中 0/0",
);
eq(
  "progress title: empty title falls back",
  getMultiShareProgressTitle({
    phase: "downloading",
    current: 1,
    total: 2,
    title: "",
  }),
  "動画",
);

const openingProgress: MultiShareProgressState = { phase: "opening" };
eq(
  "progress title: opening",
  getMultiShareProgressTitle(openingProgress),
  "共有シートを開いています…",
);
eq(
  "progress detail: opening is empty",
  formatMultiShareProgressDetail(openingProgress),
  "",
);

eq(
  "progress title: sequentialSharing",
  getMultiShareProgressTitle({
    phase: "sequentialSharing",
    current: 1,
    total: 4,
    title: "順番",
  }),
  "順番",
);
eq(
  "progress detail: sequentialSharing",
  formatMultiShareProgressDetail({
    phase: "sequentialSharing",
    current: 1,
    total: 4,
    title: "順番",
  }),
  "共有 1/4",
);

// ----------------------------------------
// summarizeMultiShareOutcome
// ----------------------------------------

eq(
  "summarizeMultiShareOutcome: all shared quietly returns null",
  summarizeMultiShareOutcome({
    shared: 3,
    failed: 0,
    cancelled: false,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  null,
);
eq(
  "summarizeMultiShareOutcome: partial failure",
  summarizeMultiShareOutcome({
    shared: 2,
    failed: 1,
    cancelled: false,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  "2件を共有しました。\n1件は共有できませんでした。",
);
eq(
  "summarizeMultiShareOutcome: cancelled while downloading",
  summarizeMultiShareOutcome({
    shared: 0,
    failed: 0,
    cancelled: true,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  "共有を途中で中止しました。",
);
eq(
  "summarizeMultiShareOutcome: cancelled after a failed download",
  summarizeMultiShareOutcome({
    shared: 0,
    failed: 1,
    cancelled: true,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  "共有を途中で中止しました。\n1件は共有できませんでした。",
);
eq(
  "summarizeMultiShareOutcome: all downloads failed",
  summarizeMultiShareOutcome({
    shared: 0,
    failed: 2,
    cancelled: false,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  "2件は共有できませんでした。",
);
eq(
  "summarizeMultiShareOutcome: nothing to share",
  summarizeMultiShareOutcome({
    shared: 0,
    failed: 0,
    cancelled: false,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  "共有できる動画がありませんでした。",
);
eq(
  "summarizeMultiShareOutcome: shared with skipped items",
  summarizeMultiShareOutcome({
    shared: 1,
    failed: 0,
    cancelled: false,
    skippedHls: 1,
    skippedNoUrl: 1,
  }),
  "1件を共有しました。\nHLS形式の1件は直接共有できないためスキップしました。\n動画URLがない1件はスキップしました。",
);
eq(
  "summarizeMultiShareOutcome: invalid counts are clamped to 0",
  summarizeMultiShareOutcome({
    shared: Number.NaN,
    failed: -1,
    cancelled: false,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  "共有できる動画がありませんでした。",
);

// ----------------------------------------
// createHomeShareTargets
// ----------------------------------------

function item(overrides: Partial<ScrapedItem> & { id: string }): ScrapedItem {
  return {
    title: "動画",
    pageUrl: "https://example.com/page",
    ...overrides,
  };
}

eq(
  "createHomeShareTargets: local, remote and order are preserved",
  createHomeShareTargets([
    {
      item: item({ id: "a", title: "ローカル", mediaUrl: " file:///app/library/a.mp4 " }),
      kind: "local",
    },
    {
      item: item({
        id: "b",
        title: "",
        mediaUrl: "https://example.com/b.mp4",
        mediaHeaders: { Referer: "https://example.com/" },
      }),
      kind: "remote",
    },
  ]),
  [
    { kind: "local", title: "ローカル", uri: "file:///app/library/a.mp4" },
    {
      kind: "remote",
      title: "動画",
      mediaUrl: "https://example.com/b.mp4",
      headers: { Referer: "https://example.com/" },
    },
  ],
);
eq(
  "createHomeShareTargets: skips entries without mediaUrl",
  createHomeShareTargets([
    { item: item({ id: "a", title: "なし" }), kind: "remote" },
    {
      item: item({ id: "b", title: "あり", mediaUrl: "https://example.com/b.mp4" }),
      kind: "remote",
    },
  ]),
  [
    {
      kind: "remote",
      title: "あり",
      mediaUrl: "https://example.com/b.mp4",
      headers: undefined,
    },
  ],
);
eq("createHomeShareTargets: empty jobs", createHomeShareTargets([]), []);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} multi-share-rules test(s) failed`);
}

console.log(`All ${passed} multi-share-rules checks passed`);
