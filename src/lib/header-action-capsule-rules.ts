/**
 * ホーム右上 HeaderActionCapsule の寸法と、⋯ の表示・非表示に伴う伸縮の計算。
 * React Native / Expo に依存しない純粋ロジック。
 * 検証: bun src/lib/tests/header-action-capsule-rules.ts
 *
 * 進捗 0..1 を受け取る関数は react-native-reanimated の worklet から呼ぶため
 * "worklet" ディレクティブを付けている（通常の JS から呼んでも普通の関数として動く）。
 */

/** カプセル内の各ボタン（⋯ / ↓ / ⚙）のセル寸法。embedded ボタン側と共通。 */
export const HEADER_ACTION_CELL_WIDTH = 40;
export const HEADER_ACTION_CELL_HEIGHT = 48;

/** カプセル左右の内側パディング。 */
export const HEADER_CAPSULE_PADDING = 6;

/**
 * ⋯ を隠した2ボタン（↓ / ⚙）時のカプセル幅: 40×2 + 6×2 = 92。
 * 3ボタン時（132）から ⋯ のセル1つ分（40）を引いた幅。
 * （SelectionBottomBar の2ボタンは 84 だが、あちらはボタンが flex-1 の36幅。
 *   こちらは各ボタンが 40×48 固定の Host なので、40幅セル×2 + 左右パディングが正しい。）
 */
export const HEADER_CAPSULE_COLLAPSED_WIDTH =
  HEADER_ACTION_CELL_WIDTH * 2 + HEADER_CAPSULE_PADDING * 2;

/** 3ボタン（⋯ / ↓ / ⚙）時のカプセル幅: 40×3 + 6×2 = 132。 */
export const HEADER_CAPSULE_EXPANDED_WIDTH =
  HEADER_ACTION_CELL_WIDTH * 3 + HEADER_CAPSULE_PADDING * 2;

/** カプセル幅の伸縮量（＝⋯ が占めるセルの幅 40）。 */
export const HEADER_CAPSULE_MENU_TRAVEL =
  HEADER_CAPSULE_EXPANDED_WIDTH - HEADER_CAPSULE_COLLAPSED_WIDTH;

/** ⋯ が完全に隠れているとき（進捗 0）のスケール。ここから 1 まで拡大しながら現れる。 */
export const HEADER_CAPSULE_MENU_MIN_SCALE = 0.7;

function clampProgress(progress: number): number {
  "worklet";
  return Math.min(1, Math.max(0, progress));
}

/** ⋯ を表示するかどうかから、静止時のカプセル幅を返す（false: 92、true: 132）。 */
export function calcHeaderCapsuleWidth(showMenu: boolean): number {
  return showMenu ? HEADER_CAPSULE_EXPANDED_WIDTH : HEADER_CAPSULE_COLLAPSED_WIDTH;
}

/** 進捗（0 = ⋯ 非表示、1 = ⋯ 表示）から、アニメーション中のカプセル幅を返す。 */
export function calcHeaderCapsuleWidthAt(progress: number): number {
  "worklet";
  return HEADER_CAPSULE_COLLAPSED_WIDTH + HEADER_CAPSULE_MENU_TRAVEL * clampProgress(progress);
}

/** 進捗（0..1）から、⋯ スロットの幅（0..40）を返す。 */
export function calcMenuSlotWidthAt(progress: number): number {
  "worklet";
  return HEADER_ACTION_CELL_WIDTH * clampProgress(progress);
}

/** 進捗（0..1）から、⋯ アイコンのスケール（0.7..1）を返す。 */
export function calcMenuSlotScaleAt(progress: number): number {
  "worklet";
  const t = clampProgress(progress);
  return HEADER_CAPSULE_MENU_MIN_SCALE + (1 - HEADER_CAPSULE_MENU_MIN_SCALE) * t;
}
