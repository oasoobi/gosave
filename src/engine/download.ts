import { File, Paths } from "expo-file-system";
import * as MediaLibrary from "expo-media-library/legacy";
import {
  execute,
  cancel as cancelFFmpeg,
} from "munim-ffmpeg";

import type { ScrapedItem } from "@/engine/types";
import { saveToAppLibrary } from "@/lib/app-library";
import { resolveItemMedia, type ResolvedMedia } from "@/lib/media-resolver";
import {
  buildDownloadFilename,
  getVideoExtensionFromName,
  getVideoExtensionFromUrl,
  type KnownVideoExtension,
} from "@/engine/media-filename";
import { isUriInsideDirectory, type LibraryEntry } from "@/lib/app-library-rules";
import { isUsableMediaSource } from "@/lib/media-source-rules";
import type { SaveDestination } from "@/lib/app-settings-rules";
import {
  DIRECT_DOWNLOAD_MAX_RETRIES,
  DIRECT_DOWNLOAD_RETRY_DELAY_MS,
  DIRECT_DOWNLOAD_STALL_TIMEOUT_MS,
  FETCH_TIMEOUT_MS,
  PLAYLIST_MAX_RETRIES,
  PLAYLIST_RETRY_DELAY_MS,
  fetchTextWithTimeout,
  fetchWithTimeout,
  isRetryableDownloadError,
  isSignedUrlAuthError,
  retryWithBackoff,
  runStallGuardedAttempt,
  StallTimeoutError,
} from "./download-resilience";
import { resolveHlsDownloadPlan } from "./hls";
import { downloadAndRemuxHls } from "./hls-download";

export type DownloadStage =
  | "downloading"
  | "converting"
  | "saving"
  | "completed";

export interface DownloadProgress {
  stage: DownloadStage;
  progress?: number;
  bytesDownloaded?: number;
  totalBytes?: number;
  timeMs?: number;
  speed?: number;
  /** HLS 並列ダウンロード時: 取得が完了したパーツ数（init + セグメント） */
  segmentsCompleted?: number;
  /** HLS 並列ダウンロード時: 取得対象の総パーツ数（init + セグメント） */
  segmentsTotal?: number;
}

export interface DownloadQuality {
  url: string;
  resolution?: string;
  width: number;
  height: number;
  bandwidth: number;
  label: string;
  isDefault: boolean;
}

export interface DownloadCallbacks {
  onProgress?: (progress: DownloadProgress) => void;
  onLog?: (message: string) => void;
}

export type SavedMedia =
  | { destination: "photos"; asset: MediaLibrary.Asset }
  | { destination: "app-library"; entry: LibraryEntry };

export interface DownloadHandle {
  promise: Promise<SavedMedia>;
  cancel: () => void;
}

export class DownloadCancelledError extends Error {
  constructor() {
    super("Download cancelled");
    this.name = "DownloadCancelledError";
  }
}

type MediaType = "mp4" | "mov" | "m4v" | "webm" | "m3u8";

const MIME_TYPES: Record<string, MediaType> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/x-m4v": "m4v",
  "video/webm": "webm",
  "application/vnd.apple.mpegurl": "m3u8",
  "application/x-mpegurl": "m3u8",
  "audio/mpegurl": "m3u8",
};

export async function getHlsQualities(
  url: string,
  headers?: Record<string, string>,
  signal?: AbortSignal,
): Promise<DownloadQuality[]> {
  // 回線変更直後の古い接続につかまらないよう、タイムアウト付きでプレイリストを取得する。
  const { response, text: playlist } = await fetchTextWithTimeout(
    url,
    { headers },
    { timeoutMs: FETCH_TIMEOUT_MS, signal }
  );

  if (!response.ok) {
    throw new Error(`Playlist request failed: ${response.status}`);
  }

  if (!playlist.trimStart().startsWith("#EXTM3U")) {
    throw new Error("Invalid HLS playlist");
  }

  const lines = playlist.split(/\r?\n/);
  const qualities: DownloadQuality[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    if (!line.startsWith("#EXT-X-STREAM-INF:")) {
      continue;
    }

    const attributes = line.substring(
      "#EXT-X-STREAM-INF:".length
    );

    const resolutionMatch = attributes.match(
      /RESOLUTION=(\d+)x(\d+)/i
    );

    const bandwidthMatch = attributes.match(
      /(?:AVERAGE-BANDWIDTH|BANDWIDTH)=(\d+)/i
    );

    let variantUrl: string | undefined;

    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j].trim();

      if (candidate && !candidate.startsWith("#")) {
        variantUrl = candidate;
        break;
      }
    }

    if (!variantUrl) continue;

    const width = Number(resolutionMatch?.[1] ?? 0);
    const height = Number(resolutionMatch?.[2] ?? 0);
    const bandwidth = Number(bandwidthMatch?.[1] ?? 0);

    qualities.push({
      url: new URL(variantUrl, url).toString(),
      resolution: resolutionMatch
        ? `${width}x${height}`
        : undefined,
      width,
      height,
      bandwidth,
      label: resolutionMatch
        ? `${height}p`
        : `${(bandwidth / 1_000_000).toFixed(1)} Mbps`,
      isDefault: false,
    });

    i++;
  }

  qualities.sort((a, b) => {
    const pixelsA = a.width * a.height;
    const pixelsB = b.width * b.height;

    if (pixelsA !== pixelsB) {
      return pixelsB - pixelsA;
    }

    return b.bandwidth - a.bandwidth;
  });

  if (qualities.length === 0) {
    return [{
      url,
      width: 0,
      height: 0,
      bandwidth: 0,
      label: "標準画質",
      isDefault: true,
    }];
  }

  qualities[0].isDefault = true;

  return qualities;
}

const DOWNLOADABLE_MEDIA_TYPES: readonly MediaType[] = [
  "mp4",
  "mov",
  "m4v",
  "webm",
  "m3u8",
];

function toMediaType(
  extension: KnownVideoExtension | undefined,
): MediaType | undefined {
  if (!extension) return undefined;
  return (DOWNLOADABLE_MEDIA_TYPES as readonly string[]).includes(extension)
    ? (extension as MediaType)
    : undefined;
}

function getUrlMediaType(url: string): MediaType | undefined {
  return toMediaType(getVideoExtensionFromUrl(url));
}

/** タイトル（ファイル名）末尾の拡張子から形式を推定する（Linkex の直リンク用） */
function getTitleMediaType(title: string | undefined): MediaType | undefined {
  return toMediaType(getVideoExtensionFromName(title));
}

function getMimeMediaType(contentType: string | null): MediaType | undefined {
  if (!contentType) return undefined;

  const mime = contentType
    .split(";")[0]
    .trim()
    .toLowerCase();

  return MIME_TYPES[mime];
}

function createFilename(item: ScrapedItem, extension: string): string {
  // タイトル末尾に動画拡張子が付いていても、保存名で二重にならないよう落としてから付ける
  return buildDownloadFilename(item.title, extension);
}

function getHeaders(headers?: Record<string, string>): string {
  if (!headers) return "";

  return Object.entries(headers)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\r\n") + "\r\n";
}

async function detectMediaType(
  url: string,
  headers?: Record<string, string>,
  titleType?: MediaType,
  signal?: AbortSignal,
): Promise<MediaType> {
  const urlType = getUrlMediaType(url);

  // HLS is identifiable from its extension.
  if (urlType === "m3u8") {
    return "m3u8";
  }

  try {
    // Range プローブが無通信のまま固まらないよう、タイムアウトとキャンセルを連動させる。
    const response = await fetchWithTimeout(
      url,
      {
        method: "GET",
        headers: {
          ...headers,
          Range: "bytes=0-0",
        },
        redirect: "follow",
      },
      { timeoutMs: FETCH_TIMEOUT_MS, signal }
    );

    const mimeType = getMimeMediaType(
      response.headers.get("content-type")
    );

    const contentRange = response.headers.get("content-range");

    console.log("[Download] Detection:", {
      url,
      status: response.status,
      contentType: response.headers.get("content-type"),
      contentRange,
    });

    // Cancel the probe body.
    await response.body?.cancel();

    if (mimeType) {
      return mimeType;
    }

    // Some servers return application/octet-stream.
    if (
      response.headers.get("content-type")
        ?.includes("application/octet-stream")
    ) {
      if (urlType) return urlType;
      if (titleType) return titleType;
    }
  } catch (error) {
    if (signal?.aborted) {
      // ユーザーのキャンセルは握りつぶさず、そのまま中断として伝える
      throw error;
    }

    console.warn("[Download] GET probe failed:", error);
  }

  if (urlType) {
    return urlType;
  }

  // Linkex の直リンクはパスに拡張子が無いので、タイトルの拡張子（.mov など）を
  // Content-Type から判定できなかったときの最後の手がかりにする。
  if (titleType) {
    return titleType;
  }

  throw new Error(
    "動画形式を判定できませんでした。サーバーのContent-Typeを確認してください。"
  );
}

async function saveToLibrary(uri: string): Promise<MediaLibrary.Asset> {
  // 写真アプリへは「追加」だけの権限でよいので writeOnly で要求する。
  const permission = await MediaLibrary.requestPermissionsAsync(true, [
    "video",
  ]);

  if (!permission.granted) {
    throw new Error(
      "写真アプリへの保存が許可されていません。設定アプリで写真への追加を許可してください。"
    );
  }

  return MediaLibrary.createAssetAsync(uri);
}

async function directHlsDownload(options: {
  url: string;
  headers?: Record<string, string>;
  outputFile: File;
  isCancelled: () => boolean;
  onProgress?: (progress: DownloadProgress) => void;
  onLog?: (message: string) => void;
  onSessionCreated?: (sessionId: number) => void;
}): Promise<void> {
  const { url, headers, outputFile } = options;
  const report = options.onProgress;
  const headerString = getHeaders(headers);

  let durationMs: number | undefined;

  const args = [
    "-y",
    "-hide_banner",
    ...(headerString
      ? ["-headers", headerString]
      : []),
    "-i",
    url,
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

  const result = await execute(
    args,

    (message) => {
      options.onLog?.(message);

      const match = message.match(
        /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/
      );

      if (match) {
        durationMs =
          (
            Number(match[1]) * 3600 +
            Number(match[2]) * 60 +
            Number(match[3])
          ) * 1000;
      }
    },

    (timeMs, sizeBytes, _bitrate, speed) => {
      report?.({
        stage: "converting",
        progress: durationMs
          ? Math.min(timeMs / durationMs, 1)
          : undefined,
        bytesDownloaded: sizeBytes,
        timeMs,
        speed,
      });
    },

    (id) => {
      options.onSessionCreated?.(id);
    }
  );

  if (options.isCancelled() || result.cancelled) {
    throw new DownloadCancelledError();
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
 * 直リンク動画（MP4/MOV など）のダウンロード。
 *
 * 回線変更（Wi-Fi ↔ モバイル、VPN 切替、IP 変更）直後は、古い接続につかまったまま
 * ダウンロードが低速・停止することがあるため、次の対策を計う:
 * - `sessionType: "foreground"`（既定の .background / nsurlsessiond による回線切替時の
 *   バックオフ・スロットリングを避ける）
 * - 無進捗（ストール）が DIRECT_DOWNLOAD_STALL_TIMEOUT_MS 続いたらその試行を打ち切る
 * - ストールや一時的なネットワークエラーは最大 DIRECT_DOWNLOAD_MAX_RETRIES 回再試行する
 * - mediaSource がある場合は再試行時に直リンクを解決し直す（回線変更で IP が変わると
 *   auth_key 付き直リンクが 403 になることがあるため）
 */
async function directFileDownload(options: {
  item: ScrapedItem;
  url: string;
  headers?: Record<string, string>;
  outputFile: File;
  selectedQuality?: DownloadQuality;
  signal: AbortSignal;
  isCancelled: () => boolean;
  onProgress?: (progress: DownloadProgress) => void;
  onLog?: (message: string) => void;
}): Promise<void> {
  const { item, outputFile, selectedQuality, signal, isCancelled } = options;
  const report = options.onProgress;

  // 画質を選んだURL固定ではない、遅延解決（mediaSource）の項目だけ再解決できる。
  const canReResolve = !selectedQuality && isUsableMediaSource(item.mediaSource);

  let downloadUrl = options.url;
  let downloadHeaders = options.headers;

  await retryWithBackoff(
    {
      maxRetries: DIRECT_DOWNLOAD_MAX_RETRIES,
      retryDelayMs: DIRECT_DOWNLOAD_RETRY_DELAY_MS,
      externalSignal: signal,
      isCancelled,
      // IP 縛りの署名付きURLが 401/403 になった場合も、再解決できるなら再試行する
      shouldRetry: (error) =>
        isRetryableDownloadError(error) ||
        (canReResolve && isSignedUrlAuthError(error)),
      onRetry: ({ attempt, maxRetries, delayMs, error }) => {
        options.onLog?.(
          error instanceof StallTimeoutError
            ? `[Download] stall timeout, retrying (${attempt}/${maxRetries}) after ${delayMs}ms`
            : `[Download] retry (${attempt}/${maxRetries}) after ${delayMs}ms: ${
                error instanceof Error ? error.message : String(error)
              }`
        );
      },
    },
    async (attempt) => {
      if (attempt > 0 && canReResolve) {
        // 回線変更で IP が変わると、接続元 IP を含む auth_key 付き直リンクが
        // 403 になることがあるため、再試行のたびに直リンクを解決し直す。
        const refreshed = await resolveItemMedia(item);

        if (refreshed) {
          downloadUrl = refreshed.url;
          downloadHeaders = refreshed.headers;
        }
      }

      await runStallGuardedAttempt(
        {
          stallTimeoutMs: DIRECT_DOWNLOAD_STALL_TIMEOUT_MS,
          externalSignal: signal,
          isCancelled,
        },
        async ({ signal: attemptSignal, reportBytes }) => {
          if (outputFile.exists) {
            outputFile.delete();
          }

          // sessionType を "foreground" に固定する: expo-file-system の既定は
          // .background（nsurlsessiond 管理）で、回線変更時にバックオフ・
          // スロットリングされやすい。HLS セグメント取得と同じ foreground
          // URLSession に揃える。
          const task = File.createDownloadTask(downloadUrl, outputFile, {
            headers: downloadHeaders,
            signal: attemptSignal,
            sessionType: "foreground",

            onProgress: ({ bytesWritten, totalBytes }) => {
              reportBytes(bytesWritten);

              // expo-file-system は Content-Length が無い場合 totalBytes を -1 で返す。
              const hasTotalBytes = Number.isFinite(totalBytes) && totalBytes > 0;

              report?.({
                stage: "downloading",
                progress: hasTotalBytes
                  ? bytesWritten / totalBytes
                  : undefined,
                bytesDownloaded: bytesWritten,
                totalBytes: hasTotalBytes ? totalBytes : undefined,
              });
            },
          });

          await task.downloadAsync();
        }
      );
    }
  );

  if (isCancelled()) {
    throw new DownloadCancelledError();
  }
}

export function downloadMedia(
  item: ScrapedItem,
  callbacks: DownloadCallbacks = {},
  selectedQuality?: DownloadQuality,
  destination: SaveDestination = "app-library",
): DownloadHandle {
  const abortController = new AbortController();

  let sessionId: number | undefined;
  let cancelled = false;

  const report = callbacks.onProgress;

  const promise = (async (): Promise<SavedMedia> => {
    let outputFile: File | undefined;
    // 一時ファイルは通常 finally で削除するが、アプリ内ライブラリへ move 成功後は
    // outputFile.uri が保存先を指すようになるため削除対象から外す。
    let shouldDeleteTempOutput = true;
    const cacheDirUri = Paths.cache.uri;

    try {
      if (cancelled) {
        throw new DownloadCancelledError();
      }

      report?.({
        stage: "downloading",
        progress: 0,
      });

      // Linkex などの遅延解決アイテムは、ダウンロード開始直前に /file/get で
      // auth_key 付きの直リンクを取得する（直リンクはキューの項目に保存しない）。
      let resolvedMedia: ResolvedMedia | null;
      try {
        resolvedMedia = await resolveItemMedia(item);
      } catch (error) {
        if (cancelled) {
          throw new DownloadCancelledError();
        }
        throw error;
      }

      if (cancelled) {
        throw new DownloadCancelledError();
      }

      if (!resolvedMedia) {
        throw new Error("動画URLを取得できませんでした。");
      }

      const url = resolvedMedia.url;
      const downloadUrl = selectedQuality?.url ?? url;
      const headers = resolvedMedia.headers;

      // Detect actual media format.
      const mediaType = await detectMediaType(
        url,
        headers,
        getTitleMediaType(item.title),
        abortController.signal,
      );

      if (cancelled) {
        throw new DownloadCancelledError();
      }

      const hls = mediaType === "m3u8";
      const extension = hls ? "mp4" : mediaType;

      outputFile = new File(
        Paths.cache,
        createFilename(item, extension)
      );

      if (outputFile.exists) {
        outputFile.delete();
      }

      // HLS download and conversion.
      if (hls) {
        // munim-ffmpeg のネイティブ実行は直列なので、セグメントを HTTP で
        // 並列取得してからローカルファイルだけで remux する。
        const resolution = await resolveHlsDownloadPlan(
          downloadUrl,
          async (playlistUrl) => {
            // 回線変更直後の古い接続でプレイリスト取得が止まらないよう、
            // タイムアウト付きで取得し、一時エラーなら再試行する。
            return retryWithBackoff(
              {
                maxRetries: PLAYLIST_MAX_RETRIES,
                retryDelayMs: PLAYLIST_RETRY_DELAY_MS,
                externalSignal: abortController.signal,
                isCancelled: () => cancelled,
                onRetry: ({ attempt, maxRetries, delayMs, error }) => {
                  callbacks.onLog?.(
                    `[Download] playlist retry (${attempt}/${maxRetries}) after ${delayMs}ms: ${
                      error instanceof Error ? error.message : String(error)
                    }`
                  );
                },
              },
              async () => {
                const { response, text } = await fetchTextWithTimeout(
                  playlistUrl,
                  { headers },
                  {
                    timeoutMs: FETCH_TIMEOUT_MS,
                    signal: abortController.signal,
                  }
                );

                if (!response.ok) {
                  throw new Error(
                    `Playlist request failed: ${response.status}`
                  );
                }

                return text;
              }
            );
          }
        );

        if (cancelled) {
          throw new DownloadCancelledError();
        }

        if (resolution.supported) {
          callbacks.onLog?.(
            `[Download] HLS parallel segments: ${resolution.plan.segments.length}` +
              (resolution.plan.initSegmentUrl ? " (+ fMP4 init)" : "")
          );

          await downloadAndRemuxHls({
            plan: resolution.plan,
            outputFile,
            headers,
            signal: abortController.signal,
            isCancelled: () => cancelled,
            onProgress: report,
            onLog: callbacks.onLog,
            onSessionCreated: (id) => {
              sessionId = id;

              if (cancelled) {
                cancelFFmpeg(id);
              }
            },
          });

          if (cancelled) {
            throw new DownloadCancelledError();
          }
        } else {
          callbacks.onLog?.(
            `[Download] HLS parallel path skipped (${resolution.reason}); using ffmpeg directly`
          );

          report?.({
            stage: "converting",
            progress: 0,
          });

          await directHlsDownload({
            url: downloadUrl,
            headers,
            outputFile,
            isCancelled: () => cancelled,
            onProgress: report,
            onLog: callbacks.onLog,
            onSessionCreated: (id) => {
              sessionId = id;

              if (cancelled) {
                cancelFFmpeg(id);
              }
            },
          });
        }
      }

      // Direct video download.
      else {
        report?.({
          stage: "downloading",
          progress: 0,
        });

        await directFileDownload({
          item,
          url,
          headers,
          outputFile,
          selectedQuality,
          signal: abortController.signal,
          isCancelled: () => cancelled,
          onProgress: report,
          onLog: callbacks.onLog,
        });
      }

      if (cancelled) {
        throw new DownloadCancelledError();
      }

      // Save to destination (photos / app-library).
      report?.({
        stage: "saving",
      });

      let saved: SavedMedia;

      if (destination === "photos") {
        const asset = await saveToLibrary(outputFile.uri);
        saved = { destination: "photos", asset };
      } else {
        // 遅延解決アイテムの直リンク（auth_key 付き）は sourceUrl として保存しない
        const libraryItem = item.mediaSource
          ? { ...item, mediaUrl: undefined }
          : item;
        const entry = await saveToAppLibrary(outputFile, libraryItem, {
          mimeType: outputFile.type,
          qualityLabel: selectedQuality?.label,
        });
        // move 成功後は outputFile.uri が library 配下を指す。
        // 保存済みファイルを finally で削除しないよう、ここで削除対象から外す。
        shouldDeleteTempOutput = false;
        saved = { destination: "app-library", entry };
      }

      report?.({
        stage: "completed",
        progress: 1,
      });

      return saved;

    } catch (error) {
      if (
        cancelled ||
        abortController.signal.aborted
      ) {
        throw new DownloadCancelledError();
      }

      throw error;
    } finally {
      // 作業用ファイルは成功・失敗・キャンセルのいずれでも残さない。
      // ただし二重ガードとして、削除フラグに加えて実際の URI が Paths.cache 配下で
      // あることも確認する（ライブラリへ移動済みの保存ファイルは絶対に消さない）。
      if (
        outputFile &&
        shouldDeleteTempOutput &&
        isUriInsideDirectory(outputFile.uri, cacheDirUri)
      ) {
        try {
          if (outputFile.exists) {
            outputFile.delete();
          }
        } catch (cleanupError) {
          console.warn("[Download] Failed to delete temporary file:", cleanupError);
          callbacks.onLog?.(
            `[Download] temporary file cleanup failed: ${
              cleanupError instanceof Error
                ? cleanupError.message
                : String(cleanupError)
            }`
          );
        }
      }
    }
  })();

  return {
    promise,

    cancel: () => {
      cancelled = true;
      abortController.abort();

      if (sessionId !== undefined) {
        cancelFFmpeg(sessionId);
      }
    },
  };
}
