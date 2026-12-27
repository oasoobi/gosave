/**
 * 回線変更（Wi-Fi ↔ モバイル、VPN 切替、IP 変更）直後のダウンロード低速・停止対策。
 *
 * - 無進捗（ストール）検知: `onProgress` の `bytesWritten` が一定時間 strictly 増えなければ
 *   その試行だけを abort する。`onProgress` が一度も来ない初回接続ハングも、
 *   試行開始時点からタイマーを張ることで検知する。
 * - リトライ: ストールや一時的なネットワークエラーは線形バックオフで再試行する。
 *   ユーザーのキャンセルは即座に伝播し、二度と再試行しない。
 * - タイムアウト付き fetch: `detectMediaType` の Range プローブや HLS プレイリスト取得にも
 *   同じキャンセル連動を効かせる。
 *
 * 純粋 TypeScript のみ（expo / react-native を import しない）。タイマー・sleep・fetch は
 * テストから差し替えられるので、Bun の単体テストでネットワークなしに全経路を検証できる。
 */

/** 直リンク動画（MP4/MOV など）: 何バイトも進まない状態を許す最大時間 */
export const DIRECT_DOWNLOAD_STALL_TIMEOUT_MS = 15_000;
/** 直リンク動画の最大再試行回数（初回 + 2 回 = 最大 3 試行） */
export const DIRECT_DOWNLOAD_MAX_RETRIES = 2;
/** 直リンク動画の再試行前待ち時間の基準（試行回数に比例: 500ms, 1000ms） */
export const DIRECT_DOWNLOAD_RETRY_DELAY_MS = 500;

/**
 * HLS の 1 セグメント: 何バイトも進まない状態を許す最大時間。
 * 4 並列（`HLS_SEGMENT_CONCURRENCY`）のワーカー枠を 1 本の死んだ接続が塞ぎ続けないよう、
 * 直リンク動画より少し短めにしている。
 */
export const HLS_SEGMENT_STALL_TIMEOUT_MS = 12_000;

/** `detectMediaType` の Range プローブや HLS プレイリスト取得のタイムアウト */
export const FETCH_TIMEOUT_MS = 10_000;
/** HLS プレイリスト取得の最大再試行回数（初回 + 2 回 = 最大 3 試行） */
export const PLAYLIST_MAX_RETRIES = 2;
/** HLS プレイリスト取得の再試行前待ち時間の基準（試行回数に比例: 400ms, 800ms） */
export const PLAYLIST_RETRY_DELAY_MS = 400;

export function createAbortError(message = "Operation aborted"): Error {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

export function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "DownloadCancelledError")
  );
}

/** 無進捗（ストール）を検知して 1 回の試行を打ち切ったときのエラー（再試行対象） */
export class StallTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`Download stalled: no data received for ${timeoutMs}ms`);
    this.name = "StallTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

/** fetch のタイムアウト（接続できない・応答が返らない） */
export class FetchTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`Request timed out after ${timeoutMs}ms`);
    this.name = "FetchTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

/** タイマーの最小インターフェース（テストから偽タイマーを注入できるようにする） */
export interface StallTimerApi {
  setTimeout(handler: () => void, timeoutMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const defaultTimers: StallTimerApi = {
  setTimeout: (handler, timeoutMs) => setTimeout(handler, timeoutMs),
  clearTimeout: (handle) =>
    clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
};

function isExternallyAborted(
  signal?: AbortSignal,
  isCancelled?: () => boolean
): boolean {
  return Boolean(signal?.aborted) || Boolean(isCancelled?.());
}

function throwIfExternallyAborted(
  signal?: AbortSignal,
  isCancelled?: () => boolean
): void {
  if (isExternallyAborted(signal, isCancelled)) {
    throw createAbortError();
  }
}

/**
 * エラーメッセージから HTTP ステータスを拾う。
 * - expo-file-system: `server returned HTTP 404`
 * - プレイリスト取得: `Playlist request failed: 403`
 */
export function getHttpStatusFromError(error: unknown): number | undefined {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const match = message.match(
    /(?:HTTP|status(?:\s*code)?|failed(?:\s+with)?)\s*[:=]?\s*(\d{3})\b/i
  );

  if (!match) return undefined;

  const status = Number(match[1]);
  return Number.isFinite(status) && status >= 100 && status <= 599
    ? status
    : undefined;
}

/** リトライしても直らないと分かる失敗（ファイル書き込み・保存系など） */
const PERMANENT_FAILURE_PATTERN =
  /failed to move downloaded file|does not give a valid file name|download completed without a saved file|invalid resume data|no space left|permission denied|not permitted|could not be saved/i;

/**
 * 失敗が一時的（再試行してよい）か。
 *
 * - ストール／タイムアウト → 再試行する
 * - ユーザーキャンセル（AbortError / DownloadCancelledError）→ 再試行しない
 * - HTTP ステータスつき → 5xx・408・429 は再試行、4xx は再試行しない
 * - ファイル書き込み系の失敗 → 再試行しない
 * - それ以外（OS のローカライズされたネットワークエラー等）→ 再試行する
 */
export function isRetryableDownloadError(error: unknown): boolean {
  if (error instanceof StallTimeoutError || error instanceof FetchTimeoutError) {
    return true;
  }

  if (isAbortError(error)) {
    return false;
  }

  const status = getHttpStatusFromError(error);
  if (status !== undefined) {
    return status >= 500 || status === 408 || status === 429;
  }

  const message = error instanceof Error ? error.message : String(error ?? "");
  if (PERMANENT_FAILURE_PATTERN.test(message)) {
    return false;
  }

  return true;
}

/**
 * IP 縛り・期限付きの署名付き直リンクが無効になった可能性がある HTTP ステータスか。
 * Linkex の `auth_key` は接続元 IP を含むため、Wi-Fi ↔ モバイルの切替後に 403 になる。
 * mediaSource から再解決できる場合に限り、再試行の対象にする。
 */
export function isSignedUrlAuthError(error: unknown): boolean {
  const status = getHttpStatusFromError(error);
  return status === 401 || status === 403;
}

/** キャンセル可能なスリープ。signal が abort されたら即座に AbortError で終わる */
export function sleepWithAbort(
  ms: number,
  signal?: AbortSignal,
  isCancelled?: () => boolean
): Promise<void> {
  if (isExternallyAborted(signal, isCancelled)) {
    return Promise.reject(createAbortError());
  }

  if (ms <= 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const handleAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", handleAbort);
      reject(createAbortError());
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", handleAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", handleAbort, { once: true });
  });
}

export interface StallWatchdog {
  /** onProgress から呼ぶ。bytesWritten が前回より strictly 増えたときだけタイマーを張り直す */
  noteBytes(bytesWritten: number): void;
  /** タイマーを止める（finally から必ず呼ぶ） */
  dispose(): void;
  /** すでにストールで発火したか */
  readonly stalled: boolean;
}

/**
 * 無進捗（ストール）監視タイマー。
 * 作成した時点でタイマーを張るので、`onProgress` が一度も来ない初回接続ハングも検知できる。
 */
export function createStallWatchdog(options: {
  timeoutMs: number;
  onStall: () => void;
  timers?: StallTimerApi;
}): StallWatchdog {
  const { timeoutMs, onStall } = options;
  const timers = options.timers ?? defaultTimers;

  let timer: unknown;
  let hasTimer = false;
  let lastBytes = -1;
  let disposed = false;
  let stalled = false;

  const arm = () => {
    if (hasTimer) {
      timers.clearTimeout(timer);
    }

    hasTimer = true;
    timer = timers.setTimeout(() => {
      hasTimer = false;
      timer = undefined;

      if (disposed || stalled) return;

      stalled = true;
      onStall();
    }, timeoutMs);
  };

  arm();

  return {
    get stalled() {
      return stalled;
    },

    noteBytes(bytesWritten: number) {
      if (disposed || stalled) return;

      // Content-Length 不明時の -1 や、同じ値の繰り返しは進捗とみなさない
      if (!Number.isFinite(bytesWritten) || bytesWritten <= lastBytes) return;

      lastBytes = bytesWritten;
      arm();
    },

    dispose() {
      disposed = true;

      if (hasTimer) {
        timers.clearTimeout(timer);
        hasTimer = false;
        timer = undefined;
      }
    },
  };
}

/** signal が abort されたら、元の Promise の結果を待たずに AbortError で reject する */
function raceWithAbort<T>(
  operation: Promise<T>,
  signal: AbortSignal
): Promise<T> {
  if (signal.aborted) {
    operation.catch(() => {});
    return Promise.reject(createAbortError());
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const handleAbort = () => {
      if (settled) return;
      settled = true;
      reject(createAbortError());
    };

    signal.addEventListener("abort", handleAbort, { once: true });

    operation.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", handleAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", handleAbort);
        reject(error);
      }
    );
  });
}

export interface StallAttempt {
  /** この試行だけの AbortSignal（外部キャンセルまたはストールで abort される） */
  signal: AbortSignal;
  /** onProgress から呼ぶ。bytesWritten が増えるとストールタイマーがリセットされる */
  reportBytes: (bytesWritten: number) => void;
}

export interface StallGuardedAttemptOptions {
  stallTimeoutMs: number;
  /** 外側のキャンセル（ユーザー操作）。abort されたら即座に AbortError で終わる */
  externalSignal?: AbortSignal;
  isCancelled?: () => boolean;
  /** テスト用に差し替えられるタイマー */
  timers?: StallTimerApi;
}

/**
 * 1 回のダウンロード試行を、ストール監視付きの専用 AbortSignal で実行する。
 *
 * - 成功: そのまま結果を返す
 * - ストール: その試行だけ abort して `StallTimeoutError` を投げる（再試行対象）
 * - 外部キャンセル: 即座に `AbortError` を投げる（再試行しない）
 */
export async function runStallGuardedAttempt<T>(
  options: StallGuardedAttemptOptions,
  run: (attempt: StallAttempt) => Promise<T>
): Promise<T> {
  const { stallTimeoutMs, externalSignal, isCancelled, timers } = options;

  throwIfExternallyAborted(externalSignal, isCancelled);

  const attemptController = new AbortController();
  const handleExternalAbort = () => attemptController.abort();
  externalSignal?.addEventListener("abort", handleExternalAbort, {
    once: true,
  });

  const watchdog = createStallWatchdog({
    timeoutMs: stallTimeoutMs,
    timers,
    onStall: () => {
      attemptController.abort();
    },
  });

  try {
    const operation = run({
      signal: attemptController.signal,
      reportBytes: (bytesWritten) => watchdog.noteBytes(bytesWritten),
    });

    return await raceWithAbort(operation, attemptController.signal);
  } catch (error) {
    if (isExternallyAborted(externalSignal, isCancelled)) {
      throw createAbortError();
    }

    if (watchdog.stalled) {
      throw new StallTimeoutError(stallTimeoutMs);
    }

    throw error;
  } finally {
    watchdog.dispose();
    externalSignal?.removeEventListener("abort", handleExternalAbort);
  }
}

export interface RetryWithBackoffOptions {
  /** 最大再試行回数（初回 + maxRetries 回 = 最大 maxRetries + 1 試行） */
  maxRetries: number;
  /** 再試行前待ち時間の基準。待ち時間は retryDelayMs * (試行回数) */
  retryDelayMs: number;
  externalSignal?: AbortSignal;
  isCancelled?: () => boolean;
  /** 失敗がリトライ対象かを判定する（既定: isRetryableDownloadError） */
  shouldRetry?: (error: unknown) => boolean;
  /** リトライする直前に呼ばれる（ログ用） */
  onRetry?: (info: {
    /** 1 始まり（何回目のリトライか） */
    attempt: number;
    maxRetries: number;
    delayMs: number;
    error: unknown;
  }) => void;
  /** テスト用に差し替えられる待ち処理 */
  sleep?: (
    ms: number,
    signal?: AbortSignal,
    isCancelled?: () => boolean
  ) => Promise<void>;
}

/**
 * 失敗した処理を線形バックオフで再試行する。
 * 外部キャンセルは待ち時間中も含めて即座に AbortError で終わる（再試行しない）。
 */
export async function retryWithBackoff<T>(
  options: RetryWithBackoffOptions,
  runAttempt: (attempt: number) => Promise<T>
): Promise<T> {
  const {
    maxRetries,
    retryDelayMs,
    externalSignal,
    isCancelled,
    shouldRetry = isRetryableDownloadError,
    onRetry,
    sleep = sleepWithAbort,
  } = options;

  const retries = Math.max(0, maxRetries);
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    throwIfExternallyAborted(externalSignal, isCancelled);

    try {
      return await runAttempt(attempt);
    } catch (error) {
      lastError = error;

      if (isExternallyAborted(externalSignal, isCancelled)) {
        throw createAbortError();
      }

      if (attempt >= retries || !shouldRetry(error)) {
        throw error;
      }

      const delayMs = retryDelayMs * (attempt + 1);

      onRetry?.({
        attempt: attempt + 1,
        maxRetries: retries,
        delayMs,
        error,
      });

      await sleep(delayMs, externalSignal, isCancelled);
    }
  }

  throw lastError ?? new Error("Download failed");
}

export interface FetchWithTimeoutOptions {
  /** 応答が返る（または body を読み終える）までの最大時間。既定は FETCH_TIMEOUT_MS */
  timeoutMs?: number;
  /** 外側のキャンセル。abort されたら即座に AbortError で終わる */
  signal?: AbortSignal;
  /** テスト用に差し替えられる fetch 実装 */
  fetchImpl?: typeof fetch;
  /** テスト用に差し替えられるタイマー */
  timers?: StallTimerApi;
}

async function runTimedFetch<T>(
  input: string | URL,
  init: RequestInit,
  options: FetchWithTimeoutOptions,
  consume?: (response: Response) => Promise<T>
): Promise<{ response: Response; body: T }> {
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const timers = options.timers ?? defaultTimers;
  const fetchImpl = options.fetchImpl ?? fetch;
  const externalSignal =
    options.signal ?? (init.signal as AbortSignal | undefined | null) ?? undefined;

  throwIfExternallyAborted(externalSignal);

  const controller = new AbortController();
  let timedOut = false;

  const handleExternalAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", handleExternalAbort, {
    once: true,
  });

  const timerHandle = timers.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await raceWithAbort(
      fetchImpl(input, { ...init, signal: controller.signal }),
      controller.signal
    );

    const body = consume
      ? await raceWithAbort(consume(response), controller.signal)
      : (undefined as T);

    return { response, body };
  } catch (error) {
    if (isExternallyAborted(externalSignal)) {
      throw createAbortError();
    }

    if (timedOut) {
      throw new FetchTimeoutError(timeoutMs);
    }

    throw error;
  } finally {
    timers.clearTimeout(timerHandle);
    externalSignal?.removeEventListener("abort", handleExternalAbort);
  }
}

/** タイムアウト・外部キャンセル付きの fetch。既定のタイムアウトは FETCH_TIMEOUT_MS */
export function fetchWithTimeout(
  input: string | URL,
  init: RequestInit = {},
  options: FetchWithTimeoutOptions = {}
): Promise<Response> {
  return runTimedFetch(input, init, options).then(({ response }) => response);
}

/**
 * タイムアウト・外部キャンセル付きで fetch し、body のテキストまで読み終える。
 * ヘッダー到着後の body 読み込み中の停止も同じタイムアウトで打ち切る。
 */
export async function fetchTextWithTimeout(
  input: string | URL,
  init: RequestInit = {},
  options: FetchWithTimeoutOptions = {}
): Promise<{ response: Response; text: string }> {
  const { response, body } = await runTimedFetch(
    input,
    init,
    options,
    (res) => res.text()
  );

  return { response, text: body };
}
