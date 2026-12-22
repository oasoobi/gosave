import type { ScrapedItem } from "../engine/types";

export type PlayableScrapedItem = ScrapedItem & { mediaUrl: string };

export function hasPlayableMedia(
  item: ScrapedItem,
): item is PlayableScrapedItem {
  return typeof item.mediaUrl === "string" && item.mediaUrl.trim().length > 0;
}

/** 再生できる mediaUrl があるアイテムだけを残す（写真のみのアイテムを除外） */
export function filterPlayableItems(
  items: readonly ScrapedItem[],
): PlayableScrapedItem[] {
  return items.filter(hasPlayableMedia);
}

/** index を [0, count - 1] に収める。count が 0 以下なら -1 */
export function clampItemIndex(index: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return -1;
  if (!Number.isFinite(index)) return 0;
  return Math.min(Math.max(Math.trunc(index), 0), Math.trunc(count) - 1);
}

/**
 * 横ページングのスクロール位置(px)から、最寄りのページのインデックスを返す。
 * viewportWidth が不正なら先頭ページ、count が 0 以下なら -1 を返す。
 */
export function getPageIndexForOffset(
  offsetX: number,
  viewportWidth: number,
  count: number,
): number {
  if (!Number.isFinite(count) || count <= 0) return -1;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return clampItemIndex(0, count);
  }
  if (!Number.isFinite(offsetX)) return clampItemIndex(0, count);
  return clampItemIndex(Math.round(offsetX / viewportWidth), count);
}

/** 選択されたアイテムのインデックスを参照一致 → id/mediaUrl 一致の順で探す */
export function findItemIndex(
  items: readonly ScrapedItem[],
  target: ScrapedItem,
): number {
  const byReference = items.indexOf(target);
  if (byReference >= 0) return byReference;
  return items.findIndex(
    (item) => item.id === target.id && item.mediaUrl === target.mediaUrl,
  );
}
