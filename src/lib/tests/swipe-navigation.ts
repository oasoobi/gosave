/**
 * Verification script for src/lib/swipe-navigation.ts.
 *
 * Run: bun src/lib/tests/swipe-navigation.ts
 */

import type { ScrapedItem } from "../../engine/types";
import {
  clampItemIndex,
  filterPlayableItems,
  findItemIndex,
  getIndexAfterDelete,
  getPageIndexForOffset,
  hasPlayableMedia,
} from "../swipe-navigation";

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

const item = (
  id: string,
  extra: Partial<ScrapedItem> = {},
): ScrapedItem => ({
  id,
  title: `title-${id}`,
  pageUrl: `https://example.com/${id}`,
  ...extra,
});

// ---- clampItemIndex ----
eq("clamp: in range", clampItemIndex(2, 5), 2);
eq("clamp: first", clampItemIndex(0, 5), 0);
eq("clamp: last", clampItemIndex(4, 5), 4);
eq("clamp: negative", clampItemIndex(-1, 5), 0);
eq("clamp: overflow", clampItemIndex(9, 5), 4);
eq("clamp: non-integer", clampItemIndex(2.9, 5), 2);
eq("clamp: NaN index", clampItemIndex(Number.NaN, 5), 0);
eq("clamp: empty list", clampItemIndex(0, 0), -1);
eq("clamp: negative count", clampItemIndex(0, -3), -1);
eq("clamp: NaN count", clampItemIndex(0, Number.NaN), -1);

// ---- getPageIndexForOffset ----
eq("page index: offset 0", getPageIndexForOffset(0, 400, 4), 0);
eq("page index: exact page 2", getPageIndexForOffset(800, 400, 4), 2);
eq("page index: less than half stays", getPageIndexForOffset(190, 400, 4), 0);
eq("page index: half rounds next", getPageIndexForOffset(200, 400, 4), 1);
eq("page index: more than half goes next", getPageIndexForOffset(210, 400, 4), 1);
eq("page index: last page", getPageIndexForOffset(1200, 400, 4), 3);
eq("page index: beyond last clamps", getPageIndexForOffset(5000, 400, 4), 3);
eq("page index: negative bounce clamps to first", getPageIndexForOffset(-120, 400, 4), 0);
eq("page index: NaN offset falls back to first", getPageIndexForOffset(Number.NaN, 400, 4), 0);
eq("page index: Infinity offset falls back to first", getPageIndexForOffset(Number.POSITIVE_INFINITY, 400, 4), 0);
eq("page index: zero width falls back to first", getPageIndexForOffset(800, 0, 4), 0);
eq("page index: negative width falls back to first", getPageIndexForOffset(800, -400, 4), 0);
eq("page index: NaN width falls back to first", getPageIndexForOffset(800, Number.NaN, 4), 0);
eq("page index: empty list", getPageIndexForOffset(0, 400, 0), -1);
eq("page index: negative count", getPageIndexForOffset(0, 400, -2), -1);
eq("page index: NaN count", getPageIndexForOffset(0, 400, Number.NaN), -1);
eq("page index: single page", getPageIndexForOffset(0, 400, 1), 0);

// ---- hasPlayableMedia / filterPlayableItems ----
eq("playable: media url", hasPlayableMedia(item("a", { mediaUrl: "https://x/v.mp4" })), true);
eq("playable: no media url", hasPlayableMedia(item("b", { image: "https://x/i.jpg" })), false);
eq("playable: empty media url", hasPlayableMedia(item("c", { mediaUrl: "" })), false);
eq("playable: blank media url", hasPlayableMedia(item("d", { mediaUrl: "   " })), false);

const mixed = [
  item("video1", { mediaUrl: "https://x/v1.mp4", image: "https://x/t1.jpg" }),
  item("photo", { image: "https://x/p.jpg" }),
  item("video2", { mediaUrl: "https://x/v2.mp4" }),
  item("empty", { mediaUrl: "" }),
];
eq(
  "filterPlayableItems: keeps only videos in order",
  filterPlayableItems(mixed).map((i) => i.id),
  ["video1", "video2"],
);
eq("filterPlayableItems: all photos", filterPlayableItems([item("p", { image: "i" })]), []);
eq("filterPlayableItems: empty input", filterPlayableItems([]), []);

// ---- findItemIndex ----
const list = [
  item("a", { mediaUrl: "https://x/a.mp4" }),
  item("b", { mediaUrl: "https://x/b.mp4" }),
  item("b", { mediaUrl: "https://x/b.mp4" }),
];
eq("findItemIndex: reference match", findItemIndex(list, list[2]), 2);
eq(
  "findItemIndex: fallback match by id + mediaUrl",
  findItemIndex(list, item("b", { mediaUrl: "https://x/b.mp4" })),
  1,
);
eq(
  "findItemIndex: different media url with same id is not found",
  findItemIndex(list, item("b", { mediaUrl: "https://x/other.mp4" })),
  -1,
);
eq("findItemIndex: unknown item", findItemIndex(list, item("z")), -1);
eq("findItemIndex: empty list", findItemIndex([], list[0]), -1);
eq(
  "findItemIndex: playable list from filter",
  findItemIndex(filterPlayableItems(mixed), mixed[2]),
  1,
);

// ---- getIndexAfterDelete ----
eq("after delete: middle keeps index for next item", getIndexAfterDelete(1, 3), 1);
eq("after delete: first keeps 0", getIndexAfterDelete(0, 3), 0);
eq("after delete: last clamps to previous", getIndexAfterDelete(2, 3), 1);
eq("after delete: two items, first", getIndexAfterDelete(0, 2), 0);
eq("after delete: two items, last", getIndexAfterDelete(1, 2), 0);
eq("after delete: last remaining item closes (-1)", getIndexAfterDelete(0, 1), -1);
eq("after delete: empty list before delete", getIndexAfterDelete(0, 0), -1);
eq("after delete: negative count", getIndexAfterDelete(0, -2), -1);
eq("after delete: NaN count", getIndexAfterDelete(0, Number.NaN), -1);
eq("after delete: out of range index clamps", getIndexAfterDelete(9, 4), 2);
eq("after delete: negative index clamps to 0", getIndexAfterDelete(-2, 4), 0);
eq("after delete: non-integer index truncates", getIndexAfterDelete(1.9, 4), 1);
eq("after delete: NaN index falls back to 0", getIndexAfterDelete(Number.NaN, 4), 0);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} swipe-navigation test(s) failed`);
}

console.log(`All ${passed} swipe-navigation checks passed`);
