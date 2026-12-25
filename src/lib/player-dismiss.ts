/**
 * 動画プレイヤーを下スワイプで閉じる操作の純粋ロジック。
 *
 * 単位は React Native の PanResponder の gestureState に合わせる:
 * - dx / dy は px
 * - vx / vy は px/ms（PanResponder は経過 ms で割った値を返す。800 px/s = 0.8 px/ms）
 */

/** 下スワイプとして受け付け始める縦移動量(px)。これ未満の小さな揺れでは反応しない */
export const DISMISS_START_OFFSET_Y = 12;

/**
 * 下スワイプ開始に必要な「下方向の移動 / |横方向の移動|」の比率。
 * 縦優勢の移動だけを受け付け、横スワイプ（FlatList のページング）と競合しないようにする
 */
export const DISMISS_START_HORIZONTAL_RATIO = 1.5;

/** 指を離した時点でこの距離(px)以上下がっていれば閉じる */
export const DISMISS_DISTANCE_THRESHOLD = 110;

/** 距離が短くても、この下向き速度(px/ms = 800 px/s)以上なら閉じる */
export const DISMISS_VELOCITY_THRESHOLD = 0.8;

/** 速度だけで閉じる判定に必要な最低の下移動量(px)。ほとんど動かずに離しただけの誤爆を防ぐ */
export const DISMISS_MIN_VELOCITY_DISTANCE = 20;

/** 進捗（縮小・背景の透過）が最大になる距離の、画面高さに対する比率 */
export const DISMISS_PROGRESS_DISTANCE_RATIO = 0.4;

/** ドラッグ中の下移動量を 0 以上に丸める（上方向には動かさない） */
export function clampDismissOffset(dy: number): number {
  return Number.isFinite(dy) && dy > 0 ? dy : 0;
}

/**
 * 下スワイプとしてジェスチャーを取り始めるか。
 * 下方向へ十分動いていて、横方向より縦方向が優勢なときだけ true。
 * 上方向（dy < 0）や横スワイプ（|dx| が大きい）では false を返す。
 */
export function shouldStartVerticalDismiss(dx: number, dy: number): boolean {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  if (dy < DISMISS_START_OFFSET_Y) return false;
  return dy >= Math.abs(dx) * DISMISS_START_HORIZONTAL_RATIO;
}

/**
 * 指を離したときにプレイヤーを閉じるか。
 * 下移動量がしきい値以上、または短くても下向きの速度が十分速い（フリック）なら閉じる。
 */
export function shouldDismissVerticalSwipe(
  dy: number,
  vy: number,
): boolean {
  if (!Number.isFinite(dy) || dy <= 0) return false;
  if (dy >= DISMISS_DISTANCE_THRESHOLD) return true;
  if (!Number.isFinite(vy) || vy < DISMISS_VELOCITY_THRESHOLD) return false;
  return dy >= DISMISS_MIN_VELOCITY_DISTANCE;
}

/** 下スワイプの進捗(0〜1)。画面高さの一定割合下がった時点で 1 になる */
export function calcDismissProgress(dy: number, viewportHeight: number): number {
  if (!Number.isFinite(dy) || dy <= 0) return 0;
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0;
  const distance = viewportHeight * DISMISS_PROGRESS_DISTANCE_RATIO;
  if (distance <= 0) return 0;
  return Math.min(dy / distance, 1);
}

/** 下スワイプ中のコンテンツの縮小率（1 → 0.92） */
export function calcDismissScale(dy: number, viewportHeight: number): number {
  return 1 - calcDismissProgress(dy, viewportHeight) * 0.08;
}

/** 下スワイプ中の黒背景の不透明度（1 → 0.4） */
export function calcDismissBackdropOpacity(
  dy: number,
  viewportHeight: number,
): number {
  return 1 - calcDismissProgress(dy, viewportHeight) * 0.6;
}
