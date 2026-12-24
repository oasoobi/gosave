import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import type { ScrapedItem } from "@/engine/types";
import { isUriInsideDirectory } from "@/lib/app-library-rules";
import { isHlsMediaUrl } from "@/lib/multi-select";
import {
  getShareVideoExtension,
  getShareVideoFilename,
} from "@/lib/share-filename";

/**
 * 1件分の共有ジョブ。
 * prepare が返した cleanup は、共有シートが閉じた後（失敗時も含む）に必ず呼ばれる。
 */
export type ShareJob = {
  title: string;
  prepare: () => Promise<{ uri: string; cleanup?: () => void }>;
  shareOptions?: Sharing.SharingOptions;
};

export type ShareSequenceProgress = {
  index: number;
  total: number;
  title: string;
};

export type ShareSequenceResult = {
  total: number;
  shared: number;
  failed: number;
  cancelled: boolean;
};

function getVideoShareOptions(ext: string): Sharing.SharingOptions {
  const isMov = ext === "mov";

  return {
    mimeType: isMov ? "video/quicktime" : "video/mp4",
    UTI: isMov ? "com.apple.quicktime-movie" : "public.mpeg-4",
  };
}

/**
 * 端末内の動画ファイル（アプリ内ライブラリなど）をそのまま共有するジョブ。
 * 元のファイルはコピーも削除もしない。
 */
export function createLocalVideoShareJob(title: string, uri: string): ShareJob {
  const ext = getShareVideoExtension(uri, title);

  return {
    title,
    prepare: async () => ({ uri }),
    shareOptions: getVideoShareOptions(ext),
  };
}

/**
 * ホームの結果一覧の動画を共有するジョブ。
 * - リモート動画: Paths.cache に一時ダウンロードして共有し、共有後に一時ファイルを削除する
 * - file://: そのまま共有する（削除しない）
 * - HLS・URL なし: null（呼び出し側が planHomeShare で事前に除外する）
 */
export function createHomeVideoShareJob(item: ScrapedItem): ShareJob | null {
  const mediaUrl = item.mediaUrl?.trim();
  if (!mediaUrl) return null;

  const title = item.title || "動画";

  if (/^file:\/\//i.test(mediaUrl)) {
    return createLocalVideoShareJob(title, mediaUrl);
  }

  if (isHlsMediaUrl(mediaUrl)) return null;

  const ext = getShareVideoExtension(mediaUrl, item.title);
  const filename = getShareVideoFilename(mediaUrl, item.title);

  return {
    title,
    shareOptions: getVideoShareOptions(ext),
    prepare: async () => {
      const dest = new File(Paths.cache, filename);
      if (dest.exists) dest.delete();

      const file = await File.downloadFileAsync(mediaUrl, dest, {
        headers: item.mediaHeaders,
      });

      // 共有シートが閉じたら一時ファイルを残さない。
      // 二重ガードとして、実際の URI が Paths.cache 配下であることも確認してから削除する。
      const cleanup = () => {
        try {
          if (file.exists && isUriInsideDirectory(file.uri, Paths.cache.uri)) {
            file.delete();
          }
        } catch (error) {
          console.warn("[Share] temporary file cleanup failed:", error);
        }
      };

      return { uri: file.uri, cleanup };
    },
  };
}

/** この端末で共有シートを開けるか。 */
export async function isSharingAvailable(): Promise<boolean> {
  try {
    return await Sharing.isAvailableAsync();
  } catch (error) {
    console.warn("[Share] isAvailableAsync failed:", error);
    return false;
  }
}

/**
 * 共有ジョブを順番に処理する。
 * expo-sharing の shareAsync は単一 URL しか受け取れないため、
 * 1件ずつダウンロード → 共有シートを開く → 一時ファイル削除 を繰り返す。
 * 各ジョブの失敗は記録して次のジョブへ進み、一時ファイルの後始末は必ず行う。
 */
export async function shareJobsSequentially(
  jobs: readonly ShareJob[],
  options: {
    onProgress?: (progress: ShareSequenceProgress) => void;
    isCancelled?: () => boolean;
  } = {},
): Promise<ShareSequenceResult> {
  const { onProgress, isCancelled } = options;
  const total = jobs.length;
  let shared = 0;
  let failed = 0;
  let cancelled = false;

  for (let i = 0; i < jobs.length; i += 1) {
    if (isCancelled?.()) {
      cancelled = true;
      break;
    }

    const job = jobs[i];
    onProgress?.({ index: i + 1, total, title: job.title });

    let prepared: { uri: string; cleanup?: () => void } | undefined;

    try {
      prepared = await job.prepare();

      if (isCancelled?.()) {
        cancelled = true;
        break;
      }

      await Sharing.shareAsync(prepared.uri, job.shareOptions);
      shared += 1;
    } catch (error) {
      console.warn("[Share] failed to share item:", error);
      failed += 1;
    } finally {
      try {
        prepared?.cleanup?.();
      } catch (error) {
        console.warn("[Share] cleanup failed:", error);
      }
    }
  }

  return { total, shared, failed, cancelled };
}
