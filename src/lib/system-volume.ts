/**
 * システム音量（0〜1）の値を扱うヘルパー。
 * react-native-volume-manager は 0〜1 の volume を返すが、
 * 端末・プラットフォームによっては範囲外や NaN が来ることがあるため丸める。
 */
export function clampVolume(value: number, fallback = 1): number {
  if (!Number.isFinite(value)) return clampVolume(fallback, 0);
  return Math.min(1, Math.max(0, value));
}
