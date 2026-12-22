const BYTE_UNITS = ["KB", "MB", "GB", "TB"] as const;

export type DownloadSizeInfo = {
  bytesDownloaded?: number;
  totalBytes?: number;
};

function isNonNegativeFinite(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isPositiveFinite(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * バイト数を人間が読みやすい形式に整形する。
 * 例: 0 -> "0 B", 1536 -> "1.5 KB", 12884902 -> "12.3 MB"
 * 不正な値（undefined / NaN / 負数）の場合は undefined を返す。
 */
export function formatBytes(bytes: number | undefined): string | undefined {
  if (!isNonNegativeFinite(bytes)) return undefined;

  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }

  let value = bytes / 1024;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(1)} ${BYTE_UNITS[unitIndex]}`;
}

/**
 * ダウンロード進捗からサイズ表示用の文字列を作る。
 * - 取得済み・合計ともに分かる: "12.3 MB / 45.6 MB"
 * - 合計が不明（HLS や Content-Length なし）: "12.3 MB"
 * - 取得済みが不明で合計だけ分かる: "合計 45.6 MB"
 * - どちらも無い/不正: undefined（表示を省略する）
 *
 * totalBytes は expo-file-system が Content-Length なしの場合に -1 を返すため、
 * 0 以下や数値でない値は「不明」として扱う。
 */
export function formatDownloadSize(
  info: DownloadSizeInfo | null | undefined,
): string | undefined {
  if (!info) return undefined;

  const downloaded = isNonNegativeFinite(info.bytesDownloaded)
    ? formatBytes(info.bytesDownloaded)
    : undefined;

  const total = isPositiveFinite(info.totalBytes)
    ? formatBytes(info.totalBytes)
    : undefined;

  if (downloaded && total) return `${downloaded} / ${total}`;
  if (downloaded) return downloaded;
  if (total) return `合計 ${total}`;
  return undefined;
}

/**
 * 進捗通知のうち saving / completed などサイズを含まない通知でも、
 * 直前に取得できたサイズを残す。
 * 既にサイズを表示できている状態で 0 が来ても、表示が逆行しないよう前の値を残す。
 */
export function retainDownloadSize<T extends DownloadSizeInfo>(
  previous: T | null | undefined,
  next: T,
): T {
  const nextBytes = isNonNegativeFinite(next.bytesDownloaded)
    ? next.bytesDownloaded
    : undefined;
  const previousBytes = isNonNegativeFinite(previous?.bytesDownloaded)
    ? previous?.bytesDownloaded
    : undefined;

  const bytesDownloaded =
    nextBytes !== undefined && (nextBytes > 0 || previousBytes === undefined)
      ? nextBytes
      : previousBytes ?? nextBytes;

  // expo-file-system は Content-Length が無い場合 totalBytes を -1 で返す。
  const totalBytes = isPositiveFinite(next.totalBytes)
    ? next.totalBytes
    : isPositiveFinite(previous?.totalBytes)
      ? previous?.totalBytes
      : undefined;

  return { ...next, bytesDownloaded, totalBytes };
}
