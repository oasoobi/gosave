import { Directory, File, Paths } from "expo-file-system";
import { Image } from "expo-image";

import {
  computeFreedStats,
  isStartupCleanupTarget,
  type CacheStats,
} from "./cache-rules";
import { clearThumbnailMemoryCache } from "./video-thumbnail-queue";

export type { CacheStats } from "./cache-rules";

export type CacheClearResult = {
  /** 削除前後の計測から求めた解放バイト数 */
  freedBytes: number;
  /** 削除前後の計測から求めた減ったファイル数 */
  removedFiles: number;
  /** 個別削除で失敗したエントリ数 */
  failedFiles: number;
  /** 削除後のキャッシュ計測値 */
  remaining: CacheStats;
};

export type StartupCleanupResult = {
  freedBytes: number;
  removedFiles: number;
  failedFiles: number;
};

type RemoveAccumulator = {
  bytes: number;
  files: number;
  failed: number;
};

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function isDirectoryEntry(entry: File | Directory): entry is Directory {
  return entry instanceof Directory;
}

function scanEntry(entry: File | Directory, acc: CacheStats): void {
  if (isDirectoryEntry(entry)) {
    let children: (File | Directory)[] = [];

    try {
      children = entry.list();
    } catch (error) {
      console.warn("[Cache] Failed to list directory during scan:", error);
      return;
    }

    for (const child of children) {
      scanEntry(child, acc);
    }
    return;
  }

  acc.entries += 1;

  try {
    const size = entry.size;

    if (Number.isFinite(size) && size > 0) {
      acc.bytes += size;
    }
  } catch (error) {
    console.warn("[Cache] Failed to read file size during scan:", error);
  }
}

/**
 * `Paths.cache` 配下のファイル数と合計バイト数を再帰的に数える。
 * 存在しない・読めないエントリがあってもその部分を飛ばして続行する。
 * `Paths.document` や写真アプリのデータには触れない。
 */
function scanCache(): CacheStats {
  const stats: CacheStats = { bytes: 0, entries: 0 };

  try {
    const root = new Directory(Paths.cache);

    if (!root.exists) return stats;

    for (const entry of root.list()) {
      scanEntry(entry, stats);
    }
  } catch (error) {
    console.warn("[Cache] Failed to scan cache directory:", error);
  }

  return stats;
}

/**
 * キャッシュの現在のサイズと項目数を返す。
 * スキャン前に一度イベントループへ譲り、画面の「計測中」表示を描画できるようにする。
 */
export async function getCacheStats(): Promise<CacheStats> {
  await yieldToEventLoop();
  return scanCache();
}

function removeEntry(entry: File | Directory, acc: RemoveAccumulator): void {
  if (isDirectoryEntry(entry)) {
    let children: (File | Directory)[] = [];

    try {
      if (!entry.exists) return;
      children = entry.list();
    } catch (error) {
      console.warn("[Cache] Failed to list directory during cleanup:", error);
      acc.failed += 1;
      return;
    }

    for (const child of children) {
      removeEntry(child, acc);
    }

    try {
      if (entry.exists) {
        entry.delete();
      }
    } catch (error) {
      console.warn("[Cache] Failed to delete directory:", error);
      acc.failed += 1;
    }
    return;
  }

  let size = 0;

  try {
    if (!entry.exists) return;
    size = entry.size;
  } catch (error) {
    console.warn("[Cache] Failed to read file before delete:", error);
  }

  try {
    entry.delete();
    acc.files += 1;

    if (Number.isFinite(size) && size > 0) {
      acc.bytes += size;
    }
  } catch (error) {
    console.warn("[Cache] Failed to delete file:", error);
    acc.failed += 1;
  }
}

/**
 * 起動時に一度だけ呼ぶ、前回クラッシュ・強制終了で残った一時ファイルの掃除。
 *
 * 対象は `isStartupCleanupTarget` が true を返す既知のエントリのみ:
 * - `hls_*` ディレクトリ（HLS 並列ダウンロードの一時セグメント）
 * - `Paths.cache` 直下の動画ファイル（ダウンロード本体・共有用一時ファイル）
 * - `gosave-*` 画像（画像保存・共有用の一時ファイル）
 * - `ImageManipulator` ディレクトリ（expo-image-manipulator が生成したサムネイル）
 *
 * expo-image のディスクキャッシュやその他の不明なファイル・ディレクトリは消さない。
 * 失敗しても例外を投げず、アプリ起動をブロックしない。
 */
export async function cleanupStaleCaches(): Promise<StartupCleanupResult> {
  const acc: RemoveAccumulator = { bytes: 0, files: 0, failed: 0 };

  try {
    const root = new Directory(Paths.cache);

    if (!root.exists) {
      return { freedBytes: 0, removedFiles: 0, failedFiles: 0 };
    }

    let entries: (File | Directory)[] = [];

    try {
      entries = root.list();
    } catch (error) {
      console.warn("[Cache] Failed to list cache for startup cleanup:", error);
      return { freedBytes: 0, removedFiles: 0, failedFiles: 1 };
    }

    for (const entry of entries) {
      const kind = isDirectoryEntry(entry) ? "directory" : "file";

      if (!isStartupCleanupTarget(entry.name, kind)) continue;

      removeEntry(entry, acc);
    }
  } catch (error) {
    console.warn("[Cache] Startup cleanup failed:", error);
  }

  if (acc.files > 0 || acc.failed > 0) {
    console.log("[Cache] Startup cleanup:", {
      removedFiles: acc.files,
      freedBytes: acc.bytes,
      failedFiles: acc.failed,
    });
  }

  return {
    freedBytes: acc.bytes,
    removedFiles: acc.files,
    failedFiles: acc.failed,
  };
}

/**
 * ユーザー操作による `Paths.cache` 配下の全削除。
 *
 * - expo-image のメモリ・ディスクキャッシュをクリア
 * - `Paths.cache` 直下のファイル・ディレクトリを個別にエラーハンドリングしながら削除
 * - 動画サムネイルのインメモリキャッシュもクリア
 *
 * `Paths.document`（リンク履歴など）や写真アプリに保存済みのデータには触れない。
 * ダウンロード中の一時ファイルを消さないよう、UI 側でダウンロード中は呼び出さない。
 */
export async function clearAllCaches(): Promise<CacheClearResult> {
  await yieldToEventLoop();

  const before = scanCache();
  const acc: RemoveAccumulator = { bytes: 0, files: 0, failed: 0 };

  try {
    await Image.clearMemoryCache();
  } catch (error) {
    console.warn("[Cache] Failed to clear expo-image memory cache:", error);
  }

  try {
    await Image.clearDiskCache();
  } catch (error) {
    console.warn("[Cache] Failed to clear expo-image disk cache:", error);
  }

  try {
    const root = new Directory(Paths.cache);

    if (root.exists) {
      for (const entry of root.list()) {
        removeEntry(entry, acc);
      }
    }
  } catch (error) {
    console.warn("[Cache] Failed to clear cache directory:", error);
    acc.failed += 1;
  }

  // ファイルを消した後にインメモリのキャッシュを落とす。
  // 先に落とすと、表示中の一覧が削除中にサムネイルを再生成してしまう。
  clearThumbnailMemoryCache();

  const after = scanCache();
  const { freedBytes, removedFiles } = computeFreedStats(before, after);

  return {
    freedBytes,
    removedFiles,
    failedFiles: acc.failed,
    remaining: after,
  };
}
