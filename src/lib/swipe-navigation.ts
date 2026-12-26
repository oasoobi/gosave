import type { MediaSource, ScrapedItem } from "../engine/types";
import { hasResolvableMedia } from "./media-source-rules";

/**
 * 再生できる項目。
 * - 通常の動画: mediaUrl がある
 * - Linkex など遅延解決の動画: mediaUrl は空で mediaSource がある
 */
export type PlayableScrapedItem = ScrapedItem &
  (
    | { mediaUrl: string; mediaSource?: MediaSource }
    | { mediaUrl?: string; mediaSource: MediaSource }
  );

export function hasPlayableMedia(
  item: ScrapedItem,
): item is PlayableScrapedItem {
  return hasResolvableMedia(item);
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

/**
 * 一覧から deletedIndex の項目を1件削除した後の、選択インデックスを返す。
 * 削除した位置に次の項目が繰り上がるので同じインデックスを維持し、
 * 末尾を削除した場合は1つ前に寄せる。残りが0件になったら -1（プレイヤーを閉じる）。
 */
export function getIndexAfterDelete(
  deletedIndex: number,
  countBefore: number,
): number {
  if (!Number.isFinite(countBefore) || countBefore <= 0) return -1;
  const remaining = Math.trunc(countBefore) - 1;
  if (remaining <= 0) return -1;
  if (!Number.isFinite(deletedIndex)) return 0;
  return clampItemIndex(deletedIndex, remaining);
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
