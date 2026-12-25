import { formatBytes } from "./download-size";

export type CacheStats = {
  /** 合計バイト数 */
  bytes: number;
  /** ファイル数（ディレクトリは数えない） */
  entries: number;
};

export type CacheStatsDiff = {
  freedBytes: number;
  removedFiles: number;
};

const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "m4v", "webm", "mkv"]);
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp", "gif"]);

/**
 * Paths.cache 直下のエントリ名として安全か（パス区切りや親ディレクトリ参照を含まない）。
 */
export function isSafeEntryName(name: string): boolean {
  return (
    name.length > 0 &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("\0")
  );
}

/**
 * hls-download.ts が作る一時ディレクトリ `hls_${Date.now()}_${random}` か。
 */
export function isHlsTempDirName(name: string): boolean {
  return (
    isSafeEntryName(name) &&
    name.startsWith("hls_") &&
    name.length > "hls_".length
  );
}

/** 一括共有（multi-share.ts）が作る一時ディレクトリの接頭辞。 */
export const MULTI_SHARE_TEMP_DIR_PREFIX = "multi-share-";

/**
 * 一括共有が作る一時ディレクトリ `multi-share-${Date.now()}-${random}` か。
 * 共有後に通常は削除されるが、クラッシュ・強制終了で残った場合は起動時に掃除する。
 */
export function isMultiShareTempDirName(name: string): boolean {
  if (!isSafeEntryName(name) || !name.startsWith(MULTI_SHARE_TEMP_DIR_PREFIX)) {
    return false;
  }

  const rest = name.slice(MULTI_SHARE_TEMP_DIR_PREFIX.length);
  return /^\d+-[a-z0-9]+$/.test(rest);
}

/**
 * image-actions.ts が Paths.cache に落とす一時画像 `gosave-${Date.now()}.${ext}` か。
 */
export function isGosaveTempImageName(name: string): boolean {
  if (!isSafeEntryName(name)) return false;

  const match = /^gosave-\d+\.([a-z0-9]+)$/i.exec(name);
  if (!match) return false;

  return IMAGE_EXTENSIONS.has(match[1].toLowerCase());
}

/**
 * Paths.cache 直下に置かれる動画ファイルか（ダウンロード本体・共有用の一時ファイル）。
 */
export function isCacheVideoFileName(name: string): boolean {
  if (!isSafeEntryName(name)) return false;

  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return false;

  return VIDEO_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/**
 * 起動時クリーンアップの対象にするエントリか。
 *
 * 対象は「このアプリが一時ファイルとして作る既知の形」だけに限定する:
 * - ディレクトリ: `hls_*`（HLS 並列ダウンロードの一時セグメント）、
 *   `multi-share-*`（一括共有の一時ディレクトリ）、
 *   `ImageManipulator`（expo-image-manipulator が生成する動画サムネイル）
 * - ファイル: 動画拡張子のファイル（ダウンロード本体・共有用一時ファイル）、
 *   `gosave-*` の一時画像
 *
 * expo-image のディスクキャッシュやその他の不明なファイルには触れない。
 */
export function isStartupCleanupTarget(
  name: string,
  kind: "file" | "directory",
): boolean {
  if (!isSafeEntryName(name)) return false;

  if (kind === "directory") {
    return (
      isHlsTempDirName(name) ||
      isMultiShareTempDirName(name) ||
      name === "ImageManipulator"
    );
  }

  return isCacheVideoFileName(name) || isGosaveTempImageName(name);
}

function formatCount(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function sanitizeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * キャッシュサイズと項目数を表示用に整形する。
 * 例: { bytes: 1073741824, entries: 1398 } -> "1.0 GB・1,398項目"
 */
export function formatCacheStats(stats: CacheStats | null | undefined): string {
  const bytes = sanitizeNonNegative(stats?.bytes ?? 0);
  const entries = Math.floor(sanitizeNonNegative(stats?.entries ?? 0));
  const size = formatBytes(bytes) ?? "0 B";

  return `${size}・${formatCount(entries)}項目`;
}

/**
 * 削除前後のスナップショットから解放量を計算する（増えた場合も 0 未満にしない）。
 */
export function computeFreedStats(
  before: CacheStats,
  after: CacheStats,
): CacheStatsDiff {
  const freedBytes = Math.max(
    0,
    sanitizeNonNegative(before.bytes) - sanitizeNonNegative(after.bytes),
  );
  const removedFiles = Math.max(
    0,
    Math.floor(sanitizeNonNegative(before.entries)) -
      Math.floor(sanitizeNonNegative(after.entries)),
  );

  return { freedBytes, removedFiles };
}
