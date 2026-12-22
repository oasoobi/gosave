import type { ScrapedItem } from "../engine/types";

export type PlayableScrapedItem = ScrapedItem & { mediaUrl: string };

export type SwipeDirection = "previous" | "next";

/** 指を動かし始めて横スワイプと判定するまでの距離(px) */
export const SWIPE_START_DISTANCE = 12;
/** 離したときにファイルを切り替える移動距離(px) */
export const SWIPE_COMMIT_DISTANCE = 64;
/** 横スワイプとみなすための、縦移動に対する横移動の比率 */
const SWIPE_DIRECTION_RATIO = 1.5;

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
 * 隣のインデックスを返す。
 * 先頭で previous / 末尾で next のときは動かず同じインデックスを返す。
 */
export function getAdjacentIndex(
  currentIndex: number,
  direction: SwipeDirection,
  count: number,
): number {
  const current = clampItemIndex(currentIndex, count);
  if (current < 0) return -1;
  return clampItemIndex(
    direction === "next" ? current + 1 : current - 1,
    count,
  );
}

/**
 * 横移動 (dx, dy) がスワイプとして成立するときの方向を返す。
 * 左へ払う = next（次のファイル）、右へ払う = previous（前のファイル）。
 */
export function getSwipeDirection(
  dx: number,
  dy: number,
  minDistance: number = SWIPE_COMMIT_DISTANCE,
): SwipeDirection | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const distance = Math.abs(dx);
  if (distance < minDistance) return null;
  if (distance <= Math.abs(dy) * SWIPE_DIRECTION_RATIO) return null;
  return dx < 0 ? "next" : "previous";
}

/**
 * スワイプ結果のインデックスを返す。
 * スワイプでない・1件以下・端を越えようとしている場合は currentIndex のまま。
 */
export function resolveSwipeIndex(
  currentIndex: number,
  dx: number,
  dy: number,
  count: number,
  minDistance: number = SWIPE_COMMIT_DISTANCE,
): number {
  const current = clampItemIndex(currentIndex, count);
  if (current < 0) return -1;
  if (count <= 1) return current;
  const direction = getSwipeDirection(dx, dy, minDistance);
  if (direction === null) return current;
  return getAdjacentIndex(current, direction, count);
}

/**
 * ドラッグ中の表示のずらし幅(px)。端に向かうスワイプは小さく抵抗させる。
 */
export function getSwipeFeedbackOffset(
  dx: number,
  dy: number,
  currentIndex: number,
  count: number,
  viewportWidth: number,
): number {
  if (getSwipeDirection(dx, dy, SWIPE_START_DISTANCE) === null) return 0;
  const current = clampItemIndex(currentIndex, count);
  if (current < 0) return 0;
  const towardEdge = dx < 0 ? current >= count - 1 : current <= 0;
  const limit = Math.min(Math.max(viewportWidth, 0) * 0.2, 72);
  const raw = dx * (towardEdge ? 0.15 : 0.4);
  return Math.max(-limit, Math.min(limit, raw));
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
