import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import {
  isMultiShareNativeAvailable,
  shareMultipleFilesWithNativeSheet,
} from "../../modules/multi-share";
import type { MediaSource, ScrapedItem } from "@/engine/types";
import { isUriInsideDirectory } from "@/lib/app-library-rules";
import { resolveMediaSource } from "@/lib/media-resolver";
import { isUsableMediaSource } from "@/lib/media-source-rules";
import {
  buildShareTempFilename,
  createMultiShareSessionDirName,
  isDeletableShareSessionDir,
  selectShareCleanupUris,
  shouldOpenMultiShareSheet,
  type HomeShareTarget,
  type MultiShareProgressState,
} from "@/lib/multi-share-rules";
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

/** 一括共有（1回の共有シート方式 + フォールバック）の実行結果。 */
export type BulkShareResult = {
  /** 共有シートに渡した件数（0 のときは共有シートを開いていない） */
  shared: number;
  /** ダウンロード失敗などで共有できなかった件数 */
  failed: number;
  /** ダウンロード中に利用者が中止した */
  cancelled: boolean;
  /** 複数 URL 用のネイティブ共有シートを使ったか（フォールバック時は false） */
  usedNativeSheet: boolean;
  /** 共有シートが完了操作で閉じられたか（ネイティブシート時のみ意味を持つ） */
  completed: boolean;
};

export type ShareRunOptions = {
  onProgress?: (progress: MultiShareProgressState) => void;
  isCancelled?: () => boolean;
  /** ダウンロードフェーズを途中で止めるための AbortSignal */
  signal?: AbortSignal;
};

export type LocalShareTarget = {
  title: string;
  uri: string;
};

function getVideoShareOptions(ext: string): Sharing.SharingOptions {
  const isMov = ext === "mov";

  return {
    mimeType: isMov ? "video/quicktime" : "video/mp4",
    UTI: isMov ? "com.apple.quicktime-movie" : "public.mpeg-4",
  };
}

function emptyBulkResult(): BulkShareResult {
  return {
    shared: 0,
    failed: 0,
    cancelled: false,
    usedNativeSheet: false,
    completed: false,
  };
}

function normalizeSkippedCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function isAbortError(error: unknown): boolean {
  if (!error) return false;

  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  ) {
    return true;
  }

  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  return /abort/i.test(message);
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
 * リモート動画を Paths.cache 直下の一時ファイルにダウンロードして共有するジョブ。
 * 共有後に一時ファイルを削除する（Paths.cache 配下を二重ガード）。
 */
function createRemoteVideoShareJob(
  title: string,
  mediaUrl: string,
  headers?: Record<string, string>,
): ShareJob {
  const ext = getShareVideoExtension(mediaUrl, title);
  const filename = getShareVideoFilename(mediaUrl, title);

  return {
    title,
    shareOptions: getVideoShareOptions(ext),
    prepare: async () => {
      const dest = new File(Paths.cache, filename);
      if (dest.exists) dest.delete();

      const file = await File.downloadFileAsync(mediaUrl, dest, {
        headers,
        idempotent: true,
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

/**
 * 遅延解決（Linkex など）のリモート動画を共有するジョブ。
 * prepare のたびに直リンクを解決し（auth_key 付きURLは保持しない）、
 * 一時ファイルへダウンロードして共有後に削除する。
 */
function createLazyRemoteVideoShareJob(
  title: string,
  mediaSource: MediaSource,
  headers?: Record<string, string>,
): ShareJob {
  // 拡張子はタイトル（ファイル名）から決める。直リンクURLには拡張子がないため。
  const ext = getShareVideoExtension("", title);

  return {
    title,
    shareOptions: getVideoShareOptions(ext),
    prepare: async () => {
      const mediaUrl = await resolveMediaSource(mediaSource);
      const filename = getShareVideoFilename(mediaUrl, title);
      const dest = new File(Paths.cache, filename);
      if (dest.exists) dest.delete();

      const file = await File.downloadFileAsync(mediaUrl, dest, {
        headers,
        idempotent: true,
      });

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

/**
 * ホームの結果一覧の動画を共有するジョブ（フォールバックの順次共有用）。
 * - リモート動画: Paths.cache に一時ダウンロードして共有し、共有後に一時ファイルを削除する
 * - file://: そのまま共有する（削除しない）
 * - Linkex など遅延解決の項目: 共有直前に直リンクを解決する
 * - HLS・URL なし: null（呼び出し側が planHomeShare で事前に除外する）
 */
export function createHomeVideoShareJob(item: ScrapedItem): ShareJob | null {
  const title = item.title || "動画";

  if (isUsableMediaSource(item.mediaSource)) {
    return createLazyRemoteVideoShareJob(title, item.mediaSource, item.mediaHeaders);
  }

  const mediaUrl = item.mediaUrl?.trim();
  if (!mediaUrl) return null;

  if (/^file:\/\//i.test(mediaUrl)) {
    return createLocalVideoShareJob(title, mediaUrl);
  }

  if (isHlsMediaUrl(mediaUrl)) return null;

  return createRemoteVideoShareJob(title, mediaUrl, item.mediaHeaders);
}

/** 一括共有ターゲット（リモート）を、共有ジョブに変換する */
function createRemoteTargetShareJob(
  target: Extract<HomeShareTarget, { kind: "remote" }>,
): ShareJob {
  if (isUsableMediaSource(target.mediaSource)) {
    return createLazyRemoteVideoShareJob(
      target.title,
      target.mediaSource,
      target.headers,
    );
  }

  return createRemoteVideoShareJob(
    target.title,
    target.mediaUrl ?? "",
    target.headers,
  );
}

/** この端末で共有シートを開けるか（expo-sharing）。 */
export async function isSharingAvailable(): Promise<boolean> {
  try {
    return await Sharing.isAvailableAsync();
  } catch (error) {
    console.warn("[Share] isAvailableAsync failed:", error);
    return false;
  }
}

/**
 * 一括共有を開始できるか。
 * 複数 URL 用のネイティブ共有シートが使えるならそれで、使えない端末では expo-sharing で共有できるかを見る。
 */
export async function isBulkShareAvailable(): Promise<boolean> {
  if (isMultiShareNativeAvailable()) return true;
  return isSharingAvailable();
}

/**
 * 共有ジョブを順番に処理する（フォールバック用）。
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

// ----------------------------------------
// 一括共有（複数 URL を1回の共有シートで共有。案A）
// ----------------------------------------

/**
 * ハイブリッド一括共有のフォールバック。
 * ネイティブの複数 URL 共有が使えない環境（Web・Android・モジュール未リンクの古いバイナリなど）では、
 * 従来どおり1件ずつ（ダウンロード → expo-sharing の共有シート → 一時ファイル削除）へフォールバックする。
 */
async function shareHomeTargetsSequentially(
  targets: readonly HomeShareTarget[],
  options: ShareRunOptions,
): Promise<BulkShareResult> {
  const jobs: ShareJob[] = targets.map((target) =>
    target.kind === "local"
      ? createLocalVideoShareJob(target.title, target.uri)
      : createRemoteTargetShareJob(target),
  );

  const result = await shareJobsSequentially(jobs, {
    onProgress: (progress) =>
      options.onProgress?.({
        phase: "sequentialSharing",
        current: progress.index,
        total: progress.total,
        title: progress.title,
      }),
    isCancelled: options.isCancelled,
  });

  return {
    shared: result.shared,
    failed: result.failed,
    cancelled: result.cancelled,
    usedNativeSheet: false,
    completed: result.shared > 0 && !result.cancelled,
  };
}

/**
 * このセッションで作った一時ディレクトリと一時ファイルだけを削除する。
 * - 作成したファイル: 「セッションの一時ディレクトリ配下」かつ「Paths.cache 配下」の二重ガード
 * - 一時ディレクトリ: Paths.cache 配下の multi-share-* だけ
 * ローカルの元ファイル（ライブラリの動画など）には絶対に触れない。
 */
function cleanupShareSessionFiles(
  createdUris: readonly string[],
  sessionDirUri: string,
  sessionDir: Directory | null,
): void {
  const cacheDirUri = Paths.cache.uri;

  for (const uri of selectShareCleanupUris(
    createdUris,
    sessionDirUri,
    cacheDirUri,
  )) {
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch (error) {
      console.warn("[Share] temporary file cleanup failed:", error);
    }
  }

  if (!sessionDir) return;

  try {
    if (
      sessionDir.exists &&
      isDeletableShareSessionDir(sessionDir.uri, cacheDirUri)
    ) {
      sessionDir.delete();
    }
  } catch (error) {
    console.warn("[Share] temporary directory cleanup failed:", error);
  }
}

/**
 * ホームの一括共有（案A）。
 * 1. リモート動画は Paths.cache の一意な一時ディレクトリ（multi-share-*）へ順番にダウンロード
 *    - ファイル名は選択順の連番付き（01-, 02-, ...）で衝突しない
 *    - 中止ボタン（isCancelled / signal）でダウンロードフェーズを中断できる
 * 2. 成功件（ローカル file:// + ダウンロード成功分）が1件以上なら、ネイティブの共有シートを1回だけ開く
 * 3. シートが閉じたら（完了・キャンセル・エラーいずれも finally で）このセッションの一時ファイルだけ削除する
 * ネイティブモジュールが使えない環境では従来の順次共有へフォールバックする。
 */
export async function shareHomeTargets(
  targets: readonly HomeShareTarget[],
  options: ShareRunOptions = {},
): Promise<BulkShareResult> {
  if (targets.length === 0) return emptyBulkResult();

  if (!isMultiShareNativeAvailable()) {
    return shareHomeTargetsSequentially(targets, options);
  }

  const { onProgress, isCancelled, signal } = options;
  const remoteTotal = targets.reduce(
    (count, target) => count + (target.kind === "remote" ? 1 : 0),
    0,
  );

  let sessionDir: Directory | null = null;
  let sessionDirUri = "";
  const createdUris: string[] = [];

  try {
    if (remoteTotal > 0) {
      sessionDir = new Directory(
        Paths.cache,
        createMultiShareSessionDirName(),
      );
      sessionDir.create({ intermediates: true, idempotent: true });
      sessionDirUri = sessionDir.uri;
    }

    const readyUris: string[] = [];
    let failed = 0;
    let cancelled = false;
    let downloadIndex = 0;

    for (const target of targets) {
      if (isCancelled?.() || signal?.aborted) {
        cancelled = true;
        break;
      }

      if (target.kind === "local") {
        readyUris.push(target.uri);
        continue;
      }

      const fileIndex = downloadIndex;
      downloadIndex += 1;

      onProgress?.({
        phase: "downloading",
        current: downloadIndex,
        total: remoteTotal,
        title: target.title,
      });

      if (!sessionDir) {
        failed += 1;
        continue;
      }

      try {
        // Linkex など遅延解決の項目は、ダウンロード直前に直リンクを解決する
        const mediaUrl = isUsableMediaSource(target.mediaSource)
          ? await resolveMediaSource(target.mediaSource)
          : (target.mediaUrl ?? "");

        if (isCancelled?.() || signal?.aborted) {
          cancelled = true;
          break;
        }

        const filename = buildShareTempFilename(
          fileIndex,
          getShareVideoFilename(mediaUrl, target.title),
        );
        const dest = new File(sessionDir, filename);
        const file = await File.downloadFileAsync(mediaUrl, dest, {
          headers: target.headers,
          idempotent: true,
          signal,
        });
        createdUris.push(file.uri);

        if (isCancelled?.() || signal?.aborted) {
          cancelled = true;
          break;
        }

        readyUris.push(file.uri);
      } catch (error) {
        if (isCancelled?.() || signal?.aborted || isAbortError(error)) {
          cancelled = true;
          break;
        }
        console.warn("[Share] failed to download item for bulk share:", error);
        failed += 1;
      }
    }

    if (!cancelled && shouldOpenMultiShareSheet(readyUris.length)) {
      onProgress?.({ phase: "opening" });
      const nativeResult = await shareMultipleFilesWithNativeSheet(readyUris);
      // ネイティブ側で存在しない・ディレクトリだったファイルは除外され、skippedCount で返る。
      const skipped = normalizeSkippedCount(nativeResult.skippedCount);
      const sharedCount = Math.max(0, readyUris.length - skipped);

      return {
        shared: sharedCount,
        failed: failed + skipped,
        cancelled: false,
        usedNativeSheet: true,
        completed: sharedCount > 0 && nativeResult.completed !== false,
      };
    }

    return {
      shared: 0,
      failed,
      cancelled,
      usedNativeSheet: true,
      completed: false,
    };
  } finally {
    cleanupShareSessionFiles(createdUris, sessionDirUri, sessionDir);
  }
}

/**
 * ライブラリの一括共有。
 * すべてローカル file:// なのでダウンロード不要。選択した URI をまとめて1回の共有シートで共有し、
 * 元ファイルは削除しない。ネイティブモジュールが無い環境では従来の順次共有へフォールバックする。
 */
export async function shareLocalFilesInOneSheet(
  targets: readonly LocalShareTarget[],
  options: ShareRunOptions = {},
): Promise<BulkShareResult> {
  if (targets.length === 0) return emptyBulkResult();

  if (!isMultiShareNativeAvailable()) {
    const jobs = targets.map((target) =>
      createLocalVideoShareJob(target.title || "動画", target.uri),
    );

    const result = await shareJobsSequentially(jobs, {
      onProgress: (progress) =>
        options.onProgress?.({
          phase: "sequentialSharing",
          current: progress.index,
          total: progress.total,
          title: progress.title,
        }),
      isCancelled: options.isCancelled,
    });

    return {
      shared: result.shared,
      failed: result.failed,
      cancelled: result.cancelled,
      usedNativeSheet: false,
      completed: result.shared > 0 && !result.cancelled,
    };
  }

  options.onProgress?.({ phase: "opening" });
  const nativeResult = await shareMultipleFilesWithNativeSheet(
    targets.map((target) => target.uri),
  );
  const skipped = normalizeSkippedCount(nativeResult.skippedCount);
  const sharedCount = Math.max(0, targets.length - skipped);

  return {
    shared: sharedCount,
    failed: skipped,
    cancelled: false,
    usedNativeSheet: true,
    completed: sharedCount > 0 && nativeResult.completed !== false,
  };
}
