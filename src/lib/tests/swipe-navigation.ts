/**
 * Verification script for src/lib/swipe-navigation.ts.
 *
 * Run: bun src/lib/tests/swipe-navigation.ts
 */

import type { ScrapedItem } from "../../engine/types";
import {
  SWIPE_COMMIT_DISTANCE,
  SWIPE_START_DISTANCE,
  clampItemIndex,
  filterPlayableItems,
  findItemIndex,
  getAdjacentIndex,
  getSwipeDirection,
  getSwipeFeedbackOffset,
  hasPlayableMedia,
  resolveSwipeIndex,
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

// ---- getAdjacentIndex ----
eq("adjacent: middle next", getAdjacentIndex(1, "next", 4), 2);
eq("adjacent: middle previous", getAdjacentIndex(1, "previous", 4), 0);
eq("adjacent: first previous stays", getAdjacentIndex(0, "previous", 4), 0);
eq("adjacent: last next stays", getAdjacentIndex(3, "next", 4), 3);
eq("adjacent: single item next stays", getAdjacentIndex(0, "next", 1), 0);
eq("adjacent: single item previous stays", getAdjacentIndex(0, "previous", 1), 0);
eq("adjacent: empty list", getAdjacentIndex(0, "next", 0), -1);
eq("adjacent: out-of-range current clamps", getAdjacentIndex(10, "previous", 4), 2);

// ---- getSwipeDirection ----
eq("direction: left commits next", getSwipeDirection(-80, 0), "next");
eq("direction: right commits previous", getSwipeDirection(80, 0), "previous");
eq("direction: exact threshold next", getSwipeDirection(-SWIPE_COMMIT_DISTANCE, 0), "next");
eq(
  "direction: just below threshold",
  getSwipeDirection(-(SWIPE_COMMIT_DISTANCE - 1), 0),
  null,
);
eq("direction: vertical drag ignored", getSwipeDirection(-80, 60), null);
eq("direction: diagonal within ratio", getSwipeDirection(-80, 20), "next");
eq("direction: diagonal over ratio", getSwipeDirection(-80, 60), null);
eq("direction: NaN dx", getSwipeDirection(Number.NaN, 0), null);
eq("direction: Infinity dy", getSwipeDirection(-80, Number.POSITIVE_INFINITY), null);
eq("direction: start threshold", getSwipeDirection(-SWIPE_START_DISTANCE, 0, SWIPE_START_DISTANCE), "next");

// ---- resolveSwipeIndex ----
eq("resolve: swipe left goes next", resolveSwipeIndex(1, -100, 0, 4), 2);
eq("resolve: swipe right goes previous", resolveSwipeIndex(2, 100, 0, 4), 1);
eq("resolve: first + right stays first", resolveSwipeIndex(0, 100, 0, 4), 0);
eq("resolve: last + left stays last", resolveSwipeIndex(3, -100, 0, 4), 3);
eq("resolve: single item disabled", resolveSwipeIndex(0, -100, 0, 1), 0);
eq("resolve: single item right disabled", resolveSwipeIndex(0, 100, 0, 1), 0);
eq("resolve: short swipe stays", resolveSwipeIndex(1, -30, 0, 4), 1);
eq("resolve: vertical swipe stays", resolveSwipeIndex(1, -100, 120, 4), 1);
eq("resolve: empty list", resolveSwipeIndex(0, -100, 0, 0), -1);
eq("resolve: custom threshold", resolveSwipeIndex(1, -30, 0, 4, 20), 2);
eq("resolve: out-of-range current clamps then moves", resolveSwipeIndex(99, 100, 0, 4), 2);
eq("resolve: NaN dx stays", resolveSwipeIndex(1, Number.NaN, 0, 4), 1);

// ---- getSwipeFeedbackOffset ----
eq("feedback: below start distance is 0", getSwipeFeedbackOffset(-5, 0, 1, 4, 400), 0);
eq("feedback: vertical drag is 0", getSwipeFeedbackOffset(-40, 40, 1, 4, 400), 0);
eq("feedback: middle left follows", getSwipeFeedbackOffset(-100, 0, 1, 4, 400), -40);
eq("feedback: capped by limit", getSwipeFeedbackOffset(-1000, 0, 1, 4, 400), -72);
eq("feedback: small viewport limit", getSwipeFeedbackOffset(-1000, 0, 1, 4, 200), -40);
eq("feedback: first item right has resistance", getSwipeFeedbackOffset(100, 0, 0, 4, 400), 15);
eq("feedback: last item left has resistance", getSwipeFeedbackOffset(-100, 0, 3, 4, 400), -15);
eq("feedback: single item right has resistance", getSwipeFeedbackOffset(100, 0, 0, 1, 400), 15);
eq("feedback: empty list is 0", getSwipeFeedbackOffset(-100, 0, 0, 0, 400), 0);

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

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} swipe-navigation test(s) failed`);
}

console.log(`All ${passed} swipe-navigation checks passed`);
