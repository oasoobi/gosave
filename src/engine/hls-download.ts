import { Directory, File, FileMode, Paths } from "expo-file-system";
import { cancel as cancelFFmpeg, execute } from "munim-ffmpeg";

import type { DownloadProgress } from "./download";
import {
  HLS_SEGMENT_STALL_TIMEOUT_MS,
  isAbortError,
  retryWithBackoff,
  runStallGuardedAttempt,
  StallTimeoutError,
} from "./download-resilience";
import {
  buildConcatListContent,
  type HlsDownloadPlan,
} from "./hls";

/** 1動画あたりの同時セグメント取得数 */
export const HLS_SEGMENT_CONCURRENCY = 4;
/** 一時エラー時のセグメント再試行回数 */
export const HLS_SEGMENT_MAX_RETRIES = 2;
/** ダウンロード中の進捗上限（変換中 0.99 の手前で止める） */
const HLS_DOWNLOAD_PROGRESS_CEILING = 0.98;
/** remux 開始時に「変換中」として通知する進捗 */
const HLS_CONVERTING_PROGRESS = 0.99;
/** fMP4 を連結するときの読み書きチャンクサイズ */
const HLS_CONCAT_CHUNK_BYTES = 1024 * 1024;
/** 再試行前の待ち時間（リトライ回数に比例して延ばす） */
const HLS_RETRY_DELAY_MS = 400;

export interface HlsParallelDownloadOptions {
  plan: HlsDownloadPlan;
  outputFile: File;
  headers?: Record<string, string>;
  signal: AbortSignal;
  isCancelled: () => boolean;
  onProgress?: (progress: DownloadProgress) => void;
  onLog?: (message: string) => void;
  onSessionCreated?: (sessionId: number) => void;
  concurrency?: number;
  maxRetries?: number;
}

interface SegmentPart {
  url: string;
  file: File;
  label: string;
}

function createAbortError(): Error {
  const error = new Error("HLS download aborted");
  error.name = "AbortError";
  return error;
}

function isAborted(options: {
  signal: AbortSignal;
  isCancelled: () => boolean;
}): boolean {
  return options.isCancelled() || options.signal.aborted;
}

function throwIfAborted(options: {
  signal: AbortSignal;
  isCancelled: () => boolean;
}): void {
  if (isAborted(options)) {
    throw createAbortError();
  }
}

async function downloadSegmentPart(
  part: SegmentPart,
  options: HlsParallelDownloadOptions,
  maxRetries: number
): Promise<void> {
  try {
    await retryWithBackoff(
      {
        maxRetries,
        retryDelayMs: HLS_RETRY_DELAY_MS,
        externalSignal: options.signal,
        isCancelled: options.isCancelled,
        onRetry: ({ attempt, maxRetries: total, error }) => {
          options.onLog?.(
            error instanceof StallTimeoutError
              ? `[HLS] stall timeout, retrying ${attempt}/${total}: ${part.label}`
              : `[HLS] retry ${attempt}/${total}: ${part.label}`
          );
        },
      },
      async () => {
        await runStallGuardedAttempt(
          {
            stallTimeoutMs: HLS_SEGMENT_STALL_TIMEOUT_MS,
            externalSignal: options.signal,
            isCancelled: options.isCancelled,
          },
          async ({ signal, reportBytes }) => {
            try {
              if (part.file.exists) {
                part.file.delete();
              }
            } catch {
              // 失敗ファイルの削除に失敗しても、再試行/クリーンアップで上書きされる
            }

            // foreground セッションで取得する: 一時ファイルはこの動画の処理中だけ
            // 必要で、キャンセル時の停止とクリーンアップを確実にするため。
            // onProgress で進捗を監視し、無進捗（ストール）が続いたら
            // HLS_SEGMENT_STALL_TIMEOUT_MS でその試行だけを打ち切って再試行する
            // （回線変更で死んだ接続が 4 並列のワーカー枠を塞ぎ続けないように）。
            const task = File.createDownloadTask(part.url, part.file, {
              headers: options.headers,
              signal,
              sessionType: "foreground",
              onProgress: ({ bytesWritten }) => {
                reportBytes(bytesWritten);
              },
            });

            await task.downloadAsync();
          }
        );
      }
    );
  } catch (error) {
    if (isAborted(options) || isAbortError(error)) {
      throw createAbortError();
    }

    const message =
      error instanceof Error
        ? error.message
        : String(error ?? "unknown error");

    throw new Error(`Failed to download ${part.label}: ${message}`);
  }
}

async function concatenateFiles(
  inputs: File[],
  destination: File
): Promise<void> {
  if (destination.exists) {
    destination.delete();
  }

  destination.create({ overwrite: true });

  const output = destination.open(FileMode.WriteOnly);

  try {
    for (const input of inputs) {
      const handle = input.open(FileMode.ReadOnly);

      try {
        let remaining = handle.size ?? input.size;

        while (remaining > 0) {
          const chunk = await handle.readBytes(
            Math.min(HLS_CONCAT_CHUNK_BYTES, remaining)
          );

          if (chunk.length === 0) break;

          await output.writeBytes(chunk);
          remaining -= chunk.length;
        }
      } finally {
        handle.close();
      }
    }
  } finally {
    output.close();
  }
}

async function buildConcatRemuxArgs(
  parts: SegmentPart[],
  tempDir: Directory,
  outputFile: File
): Promise<string[]> {
  const listFile = new File(tempDir, "concat.txt");

  if (listFile.exists) {
    listFile.delete();
  }

  await listFile.write(buildConcatListContent(parts.map((p) => p.file.uri)));

  return [
    "-y",
    "-hide_banner",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listFile.uri,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    outputFile.uri,
  ];
}

async function buildFmp4RemuxArgs(
  parts: SegmentPart[],
  tempDir: Directory,
  outputFile: File
): Promise<string[]> {
  const combined = new File(tempDir, "combined.mp4");

  // init セグメント（ftyp/moov）＋各フラグメント（moof/mdat）を順に連結すると
  // 1本の fragmented MP4 になる。
  await concatenateFiles(parts.map((p) => p.file), combined);

  return [
    "-y",
    "-hide_banner",
    "-i",
    combined.uri,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "-f",
    "mp4",
    outputFile.uri,
  ];
}

async function remuxLocalHls(
  parts: SegmentPart[],
  plan: HlsDownloadPlan,
  tempDir: Directory,
  outputFile: File,
  options: HlsParallelDownloadOptions
): Promise<void> {
  const args = plan.isFmp4
    ? await buildFmp4RemuxArgs(parts, tempDir, outputFile)
    : await buildConcatRemuxArgs(parts, tempDir, outputFile);

  let durationMs: number | undefined;

  const result = await execute(
    args,
    (message) => {
      options.onLog?.(message);

      const match = message.match(
        /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/
      );

      if (match) {
        durationMs =
          (Number(match[1]) * 3600 +
            Number(match[2]) * 60 +
            Number(match[3])) *
          1000;
      }
    },
    (timeMs, sizeBytes, _bitrate, speed) => {
      const ratio = durationMs
        ? Math.min(timeMs / durationMs, 1)
        : undefined;

      options.onProgress?.({
        stage: "converting",
        progress:
          ratio === undefined
            ? HLS_CONVERTING_PROGRESS
            : HLS_CONVERTING_PROGRESS +
              ratio * (0.999 - HLS_CONVERTING_PROGRESS),
        bytesDownloaded: sizeBytes,
        timeMs,
        speed,
      });
    },
    (id) => {
      options.onSessionCreated?.(id);

      if (isAborted(options)) {
        cancelFFmpeg(id);
      }
    }
  );

  if (isAborted(options) || result.cancelled) {
    throw createAbortError();
  }

  if (!result.success) {
    throw new Error(
      result.failStackTrace ||
        result.output ||
        `FFmpeg failed: ${result.returnCode}`
    );
  }
}

/**
 * Downloads every segment of an HLS media playlist over HTTP with bounded
 * concurrency, stores them in a temporary cache directory, then remuxes them
 * to `outputFile` with ffmpeg using only local inputs.
 *
 * The temporary directory is always removed in `finally`.
 */
export async function downloadAndRemuxHls(
  options: HlsParallelDownloadOptions
): Promise<void> {
  const { plan, outputFile } = options;
  const concurrency = Math.max(
    1,
    options.concurrency ?? HLS_SEGMENT_CONCURRENCY
  );
  const maxRetries = Math.max(
    0,
    options.maxRetries ?? HLS_SEGMENT_MAX_RETRIES
  );

  const tempDir = new Directory(
    Paths.cache,
    `hls_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
  );

  const segmentExtension = plan.isFmp4 ? "m4s" : "ts";
  const parts: SegmentPart[] = [];

  if (plan.initSegmentUrl) {
    parts.push({
      url: plan.initSegmentUrl,
      file: new File(tempDir, "init.mp4"),
      label: "init",
    });
  }

  plan.segments.forEach((url, index) => {
    parts.push({
      url,
      file: new File(
        tempDir,
        `segment_${String(index).padStart(5, "0")}.${segmentExtension}`
      ),
      label: `segment ${index + 1}/${plan.segments.length}`,
    });
  });

  const total = parts.length;

  if (total === 0) {
    throw new Error("HLS download plan has no segments");
  }

  let completed = 0;
  let bytesDownloaded = 0;

  const reportDownloading = () => {
    options.onProgress?.({
      stage: "downloading",
      progress: Math.min(completed / total, HLS_DOWNLOAD_PROGRESS_CEILING),
      bytesDownloaded,
      segmentsCompleted: completed,
      segmentsTotal: total,
    });
  };

  try {
    throwIfAborted(options);

    if (!tempDir.exists) {
      tempDir.create({ intermediates: true, idempotent: true });
    }

    if (outputFile.exists) {
      outputFile.delete();
    }

    // プレイリスト取得直後にも通知して 0% のまま固まって見えないようにする
    reportDownloading();

    let nextIndex = 0;

    const worker = async () => {
      while (true) {
        throwIfAborted(options);

        const index = nextIndex++;
        if (index >= total) return;

        const part = parts[index];

        await downloadSegmentPart(part, options, maxRetries);

        completed += 1;
        bytesDownloaded += part.file.size;

        reportDownloading();
      }
    };

    const workerCount = Math.min(concurrency, total);

    // 1本が失敗・キャンセルしても他の worker の終了を待ってから
    // finally で一時ディレクトリを削除する。
    const results = await Promise.allSettled(
      Array.from({ length: workerCount }, () => worker())
    );

    const rejected = results.find(
      (entry): entry is PromiseRejectedResult => entry.status === "rejected"
    );

    if (rejected) {
      throw rejected.reason;
    }

    throwIfAborted(options);

    options.onProgress?.({
      stage: "converting",
      progress: HLS_CONVERTING_PROGRESS,
      bytesDownloaded,
      segmentsCompleted: completed,
      segmentsTotal: total,
    });

    await remuxLocalHls(parts, plan, tempDir, outputFile, options);
  } finally {
    try {
      if (tempDir.exists) {
        tempDir.delete();
      }
    } catch (error) {
      options.onLog?.(
        `[HLS] temp directory cleanup failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
}
