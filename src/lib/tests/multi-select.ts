/**
 * Verification script for src/lib/multi-select.ts.
 *
 * Run: bun src/lib/tests/multi-select.ts
 */

import type { ScrapedItem } from "../../engine/types";
import {
  areAllSelected,
  classifyShareSource,
  clearSelectedIds,
  formatBulkDeleteConfirmMessage,
  formatBulkDownloadConfirmMessage,
  formatSelectedCount,
  formatShareProgress,
  formatShareSkipNotice,
  getActiveDownloadUrls,
  getSelectAllLabel,
  getSelectedIds,
  isHlsMediaUrl,
  isViewMode,
  pickSelectedEntries,
  planHomeDownload,
  planHomeShare,
  pruneSelectedIds,
  selectAllIds,
  summarizeBulkDeleteResult,
  summarizePhotosSaveResult,
  summarizeShareOutcome,
  toggleSelectedId,
  type ViewMode,
} from "../multi-select";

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
    pageUrl: "https://example.com/p/1",
    mediaUrl: "https://cdn.example.com/1.mp4",
    ...overrides,
  };
}

// isViewMode
eq("isViewMode: list", isViewMode("list"), true);
eq("isViewMode: grid", isViewMode("grid"), true);
eq("isViewMode: other", isViewMode("tile"), false);
eq("isViewMode: null", isViewMode(null), false);
eq("isViewMode: number", isViewMode(1), false);

// toggleSelectedId
eq(
  "toggleSelectedId: add",
  [...toggleSelectedId(new Set<string>(), "a")],
  ["a"],
);
eq(
  "toggleSelectedId: remove",
  [...toggleSelectedId(new Set(["a", "b"]), "a")],
  ["b"],
);
{
  const original = new Set(["a"]);
  toggleSelectedId(original, "b");
  eq("toggleSelectedId: does not mutate input", [...original], ["a"]);
}

// selectAllIds / clearSelectedIds
eq("selectAllIds: ids", [...selectAllIds(["a", "b", "c"])], ["a", "b", "c"]);
eq("selectAllIds: empty", [...selectAllIds([])], []);
eq("selectAllIds: ignores duplicates", [...selectAllIds(["a", "a", "b"])], ["a", "b"]);
eq("clearSelectedIds: empty", [...clearSelectedIds()], []);

// pruneSelectedIds
{
  const same = new Set(["a", "c"]);
  const kept = pruneSelectedIds(same, ["a", "b", "c"]);
  eq("pruneSelectedIds: keeps valid ids", [...kept], ["a", "c"]);
  eq("pruneSelectedIds: same identity when unchanged", kept === same, true);
}
eq(
  "pruneSelectedIds: removes stale ids in list order",
  [...pruneSelectedIds(new Set(["c", "x", "a"]), ["a", "b", "c"])],
  ["a", "c"],
);
eq(
  "pruneSelectedIds: empty valid list clears selection",
  [...pruneSelectedIds(new Set(["a"]), [])],
  [],
);

// areAllSelected
eq("areAllSelected: all", areAllSelected(new Set(["a", "b"]), ["a", "b"]), true);
eq("areAllSelected: partial", areAllSelected(new Set(["a"]), ["a", "b"]), false);
eq("areAllSelected: none", areAllSelected(new Set(), ["a", "b"]), false);
eq("areAllSelected: empty list is false", areAllSelected(new Set(), []), false);

// getSelectedIds
eq(
  "getSelectedIds: keeps list order",
  getSelectedIds(["a", "b", "c"], new Set(["c", "a"])),
  ["a", "c"],
);
eq("getSelectedIds: none", getSelectedIds(["a", "b"], new Set()), []);

// formatSelectedCount / getSelectAllLabel / formatShareProgress
eq("formatSelectedCount: 2", formatSelectedCount(2), "2項目");
eq("formatSelectedCount: 0", formatSelectedCount(0), "0項目");
eq("formatSelectedCount: negative", formatSelectedCount(-3), "0項目");
eq("formatSelectedCount: NaN", formatSelectedCount(Number.NaN), "0項目");
eq("formatSelectedCount: fractions", formatSelectedCount(2.7), "2項目");
eq("getSelectAllLabel: none/all selected", getSelectAllLabel(false), "すべて選択");
eq("getSelectAllLabel: all selected", getSelectAllLabel(true), "解除");
eq("formatShareProgress: 2/3", formatShareProgress(2, 3), "共有 2/3");
eq("formatShareProgress: clamps overflow", formatShareProgress(5, 3), "共有 3/3");
eq("formatShareProgress: clamps negative", formatShareProgress(-1, 3), "共有 0/3");
eq("formatShareProgress: zero total", formatShareProgress(1, 0), "共有 0/0");

// isHlsMediaUrl
eq("isHlsMediaUrl: m3u8", isHlsMediaUrl("https://example.com/a/index.m3u8"), true);
eq("isHlsMediaUrl: m3u8 with query", isHlsMediaUrl("https://example.com/a/index.m3u8?t=1"), true);
eq("isHlsMediaUrl: uppercase", isHlsMediaUrl("https://example.com/A.M3U8"), true);
eq("isHlsMediaUrl: mp4", isHlsMediaUrl("https://example.com/a.mp4"), false);
eq("isHlsMediaUrl: m3u8 in query only", isHlsMediaUrl("https://example.com/a.mp4?f=x.m3u8"), false);
eq("isHlsMediaUrl: undefined", isHlsMediaUrl(undefined), false);
eq("isHlsMediaUrl: empty", isHlsMediaUrl("  "), false);

// classifyShareSource
eq("classifyShareSource: none", classifyShareSource(undefined), "none");
eq("classifyShareSource: empty", classifyShareSource(""), "none");
eq("classifyShareSource: local", classifyShareSource("file:///var/video.mp4"), "local");
eq("classifyShareSource: uppercase file scheme", classifyShareSource("FILE:///var/video.mp4"), "local");
eq("classifyShareSource: hls", classifyShareSource("https://example.com/index.m3u8"), "hls");
eq("classifyShareSource: remote", classifyShareSource("https://example.com/v.mp4"), "remote");

// planHomeShare
{
  const items = [
    item({ id: "a", mediaUrl: "https://c/a.mp4" }),
    item({ id: "b", mediaUrl: "https://c/b.m3u8" }),
    item({ id: "c", mediaUrl: undefined }),
    item({ id: "d", mediaUrl: "file:///local/d.mp4" }),
    item({ id: "e", mediaUrl: "https://c/e.mp4" }),
  ];
  const plan = planHomeShare(items, new Set(["e", "b", "a", "c", "d"]));
  eq(
    "planHomeShare: keeps list order and classifies kinds",
    plan.jobs.map((j) => `${j.item.id}:${j.kind}`),
    ["a:remote", "d:local", "e:remote"],
  );
  eq("planHomeShare: skippedHls", plan.skippedHls, 1);
  eq("planHomeShare: skippedNoUrl", plan.skippedNoUrl, 1);

  const partial = planHomeShare(items, new Set(["a"]));
  eq(
    "planHomeShare: ignores unselected",
    partial.jobs.map((j) => j.item.id),
    ["a"],
  );
  eq("planHomeShare: unselected skips", [partial.skippedHls, partial.skippedNoUrl], [0, 0]);
}

// getActiveDownloadUrls
eq(
  "getActiveDownloadUrls: queued and downloading only",
  [
    ...getActiveDownloadUrls([
      { item: { mediaUrl: "https://c/queued.mp4" }, status: "queued" },
      { item: { mediaUrl: "https://c/active.mp4" }, status: "downloading" },
      { item: { mediaUrl: "https://c/done.mp4" }, status: "completed" },
      { item: { mediaUrl: "https://c/failed.mp4" }, status: "failed" },
      { item: { mediaUrl: "https://c/cancelled.mp4" }, status: "cancelled" },
      { item: { mediaUrl: undefined }, status: "queued" },
    ]),
  ],
  ["https://c/queued.mp4", "https://c/active.mp4"],
);

// planHomeDownload
{
  const items = [
    item({ id: "a", mediaUrl: "https://c/a.mp4" }),
    item({ id: "b", mediaUrl: "https://c/b.m3u8" }),
    item({ id: "c", mediaUrl: undefined }),
    item({ id: "d", mediaUrl: "https://c/d.mp4" }),
  ];
  const plan = planHomeDownload(
    items,
    new Set(["a", "b", "c", "d"]),
    new Set(["https://c/a.mp4"]),
  );
  eq(
    "planHomeDownload: HLS is included, queued and no-url skipped",
    plan.targets.map((i) => i.id),
    ["b", "d"],
  );
  eq("planHomeDownload: skippedAlreadyQueued", plan.skippedAlreadyQueued, 1);
  eq("planHomeDownload: skippedNoUrl", plan.skippedNoUrl, 1);

  const all = planHomeDownload(items, new Set(["a"]), new Set());
  eq(
    "planHomeDownload: ignores unselected",
    all.targets.map((i) => i.id),
    ["a"],
  );
}

// pickSelectedEntries
{
  const entries = [
    { id: "1", title: "one" },
    { id: "2", title: "two" },
    { id: "3", title: "three" },
  ];
  eq(
    "pickSelectedEntries: keeps list order",
    pickSelectedEntries(entries, new Set(["3", "1"])).map((e) => e.id),
    ["1", "3"],
  );
  eq("pickSelectedEntries: none", pickSelectedEntries(entries, new Set()), []);
}

// formatBulkDownloadConfirmMessage
eq(
  "formatBulkDownloadConfirmMessage: targets only",
  formatBulkDownloadConfirmMessage({
    targets: [item(), item()],
    skippedNoUrl: 0,
    skippedAlreadyQueued: 0,
  }),
  "2件をダウンロードキューに追加します。",
);
eq(
  "formatBulkDownloadConfirmMessage: with skips",
  formatBulkDownloadConfirmMessage({
    targets: [item()],
    skippedNoUrl: 2,
    skippedAlreadyQueued: 1,
  }),
  "1件をダウンロードキューに追加します。\n動画URLがない2件は対象外です。\nすでにキューにある1件は対象外です。",
);
eq(
  "formatBulkDownloadConfirmMessage: nothing to add",
  formatBulkDownloadConfirmMessage({
    targets: [],
    skippedNoUrl: 1,
    skippedAlreadyQueued: 0,
  }),
  "ダウンロードできる動画がありません。\n動画URLがない1件は対象外です。",
);

// formatShareSkipNotice
eq(
  "formatShareSkipNotice: none",
  formatShareSkipNotice({ skippedNoUrl: 0, skippedHls: 0 }),
  null,
);
eq(
  "formatShareSkipNotice: hls and no url",
  formatShareSkipNotice({ skippedNoUrl: 1, skippedHls: 2 }),
  "HLS形式の2件は直接共有できません。ダウンロードしてから共有してください。\n動画URLがない1件は共有できません。",
);

// summarizeShareOutcome
eq(
  "summarizeShareOutcome: all shared is silent",
  summarizeShareOutcome({
    shared: 3,
    failed: 0,
    cancelled: false,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  null,
);
eq(
  "summarizeShareOutcome: single shared only is silent too",
  summarizeShareOutcome({
    shared: 1,
    failed: 0,
    cancelled: false,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  null,
);
eq(
  "summarizeShareOutcome: with skipped and failed",
  summarizeShareOutcome({
    shared: 2,
    failed: 1,
    cancelled: false,
    skippedHls: 1,
    skippedNoUrl: 1,
  }),
  "2件を共有しました。\n1件は共有できませんでした。\nHLS形式の1件は直接共有できないためスキップしました。\n動画URLがない1件はスキップしました。",
);
eq(
  "summarizeShareOutcome: cancelled after some",
  summarizeShareOutcome({
    shared: 1,
    failed: 0,
    cancelled: true,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  "1件を共有しました。\n共有を途中で中止しました。",
);
eq(
  "summarizeShareOutcome: cancelled before any",
  summarizeShareOutcome({
    shared: 0,
    failed: 0,
    cancelled: true,
    skippedHls: 0,
    skippedNoUrl: 0,
  }),
  "共有を途中で中止しました。",
);

// summarizePhotosSaveResult / summarizeBulkDeleteResult
eq("summarizePhotosSaveResult: saved", summarizePhotosSaveResult(3, 0), "3件を写真アプリに保存しました。");
eq(
  "summarizePhotosSaveResult: partial",
  summarizePhotosSaveResult(2, 1),
  "2件を写真アプリに保存しました。\n1件は保存できませんでした。",
);
eq("summarizePhotosSaveResult: nothing", summarizePhotosSaveResult(0, 0), "保存できる動画がありませんでした。");
eq("summarizeBulkDeleteResult: all", summarizeBulkDeleteResult(2, 0), "2件を削除しました。");
eq(
  "summarizeBulkDeleteResult: failure",
  summarizeBulkDeleteResult(1, 2),
  "1件を削除しました。\n2件は削除できませんでした。",
);
eq("summarizeBulkDeleteResult: nothing", summarizeBulkDeleteResult(0, 0), "削除できる動画がありませんでした。");

// formatBulkDeleteConfirmMessage
eq(
  "formatBulkDeleteConfirmMessage: count",
  formatBulkDeleteConfirmMessage(3),
  "3件の動画をライブラリから削除します。この操作は取り消せません。",
);
eq(
  "formatBulkDeleteConfirmMessage: invalid count",
  formatBulkDeleteConfirmMessage(Number.NaN),
  "0件の動画をライブラリから削除します。この操作は取り消せません。",
);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} multi-select test(s) failed`);
}

console.log(`All ${passed} multi-select checks passed`);
