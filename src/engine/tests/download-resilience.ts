/**
 * Verification script for src/engine/download-resilience.ts and the
 * stall/retry/timeout wiring in src/engine/download.ts / hls-download.ts.
 *
 * すべての待ち・タイマー・fetch を差し替えて、ネットワークなしに決定的に検証する。
 *
 * Run: bun src/engine/tests/download-resilience.ts
 */

// @ts-expect-error: bun 実行時のみ使う（tsconfig に node 型が無いため型チェックは除外）
import { readFileSync } from "node:fs";
// @ts-expect-error: bun 実行時のみ使う（tsconfig に node 型が無いため型チェックは除外）
import { fileURLToPath } from "node:url";

import {
  DIRECT_DOWNLOAD_MAX_RETRIES,
  DIRECT_DOWNLOAD_RETRY_DELAY_MS,
  DIRECT_DOWNLOAD_STALL_TIMEOUT_MS,
  FETCH_TIMEOUT_MS,
  FetchTimeoutError,
  HLS_SEGMENT_STALL_TIMEOUT_MS,
  PLAYLIST_MAX_RETRIES,
  PLAYLIST_RETRY_DELAY_MS,
  StallTimeoutError,
  createAbortError,
  createStallWatchdog,
  fetchTextWithTimeout,
  fetchWithTimeout,
  getHttpStatusFromError,
  isAbortError,
  isRetryableDownloadError,
  isSignedUrlAuthError,
  retryWithBackoff,
  runStallGuardedAttempt,
  sleepWithAbort,
  type StallTimerApi,
} from "../download-resilience";

let passed = 0;
const failures: string[] = [];

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    return;
  }

  const message = detail ? `${name}: ${detail}` : name;
  failures.push(message);
  console.error(`FAIL ${message}`);
}

function eq<T>(name: string, actual: T, expected: T): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  check(name, a === e, `expected ${e}, got ${a}`);
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

/** 決定的に時間を進められる偽タイマー */
class FakeTimers implements StallTimerApi {
  private now = 0;
  private seq = 0;
  private timers = new Map<number, { at: number; handler: () => void }>();

  setTimeout(handler: () => void, timeoutMs: number): unknown {
    const id = ++this.seq;
    this.timers.set(id, { at: this.now + Math.max(0, timeoutMs), handler });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }

  get pendingCount(): number {
    return this.timers.size;
  }

  advance(ms: number): void {
    const target = this.now + ms;

    while (true) {
      let nextId: number | undefined;
      let nextAt = Infinity;

      for (const [id, entry] of this.timers) {
        if (entry.at <= target && entry.at < nextAt) {
          nextAt = entry.at;
          nextId = id;
        }
      }

      if (nextId === undefined) break;

      const entry = this.timers.get(nextId)!;
      this.timers.delete(nextId);
      this.now = entry.at;
      entry.handler();
    }

    this.now = target;
  }
}

function testConstants(): void {
  eq("constants: direct stall timeout 15s", DIRECT_DOWNLOAD_STALL_TIMEOUT_MS, 15_000);
  eq("constants: HLS segment stall timeout 12s", HLS_SEGMENT_STALL_TIMEOUT_MS, 12_000);
  eq("constants: fetch timeout 10s", FETCH_TIMEOUT_MS, 10_000);
  eq("constants: direct max retries 2", DIRECT_DOWNLOAD_MAX_RETRIES, 2);
  eq("constants: direct retry delay 500ms", DIRECT_DOWNLOAD_RETRY_DELAY_MS, 500);
  eq("constants: playlist max retries 2", PLAYLIST_MAX_RETRIES, 2);
  eq("constants: playlist retry delay 400ms", PLAYLIST_RETRY_DELAY_MS, 400);
  check(
    "constants: probe timeout < HLS segment < direct video",
    FETCH_TIMEOUT_MS < HLS_SEGMENT_STALL_TIMEOUT_MS &&
      HLS_SEGMENT_STALL_TIMEOUT_MS < DIRECT_DOWNLOAD_STALL_TIMEOUT_MS
  );
}

function testStallWatchdog(): void {
  // onProgress が一度も来なくても、試行開始からタイムアウトで発火する
  {
    const timers = new FakeTimers();
    let stalls = 0;
    const watchdog = createStallWatchdog({
      timeoutMs: 1000,
      timers,
      onStall: () => {
        stalls++;
      },
    });

    eq("watchdog: initial timer armed", timers.pendingCount, 1);
    timers.advance(999);
    check("watchdog: no stall before timeout", stalls === 0 && !watchdog.stalled);
    timers.advance(1);
    check("watchdog: stalls after timeout with no progress", stalls === 1 && watchdog.stalled);
    timers.advance(5000);
    check("watchdog: onStall fires only once", stalls === 1);

    watchdog.dispose();
    eq("watchdog: no timer left after stall", timers.pendingCount, 0);
  }

  // bytesWritten が strictly 増えるとタイマーが張り直される
  {
    const timers = new FakeTimers();
    let stalls = 0;
    const watchdog = createStallWatchdog({
      timeoutMs: 1000,
      timers,
      onStall: () => {
        stalls++;
      },
    });

    timers.advance(600);
    watchdog.noteBytes(100); // t=600, deadline 1600
    timers.advance(600); // t=1200
    check("watchdog: progress resets timer", stalls === 0 && !watchdog.stalled);

    watchdog.noteBytes(200); // t=1200, deadline 2200
    timers.advance(999); // t=2199
    check("watchdog: still alive just before new deadline", stalls === 0);
    timers.advance(1); // t=2200
    check("watchdog: stalls once progress stops", stalls === 1 && watchdog.stalled);

    watchdog.dispose();
    eq("watchdog: no timer left after dispose", timers.pendingCount, 0);
  }

  // bytesWritten が同じ値の繰り返し（0 バイトの進捗イベント等）ではリセットしない
  {
    const timers = new FakeTimers();
    let stalls = 0;
    const watchdog = createStallWatchdog({
      timeoutMs: 1000,
      timers,
      onStall: () => {
        stalls++;
      },
    });

    timers.advance(500);
    watchdog.noteBytes(0); // 0 > -1 なので初回は進捗として扱う（deadline 1500）
    timers.advance(500); // t=1000
    watchdog.noteBytes(0); // 同じ値なのでリセットしない
    watchdog.noteBytes(-1); // 負値・NaN も進捗とみなさない
    watchdog.noteBytes(Number.NaN);
    timers.advance(499); // t=1499
    check("watchdog: repeated 0-byte progress does not extend deadline", stalls === 0);
    timers.advance(1); // t=1500
    check("watchdog: stalls when progress freezes even with repeated values", stalls === 1);

    watchdog.dispose();
  }

  // dispose 後はタイマーを張らず、追加の進捗でも再アームしない
  {
    const timers = new FakeTimers();
    let stalls = 0;
    const watchdog = createStallWatchdog({
      timeoutMs: 1000,
      timers,
      onStall: () => {
        stalls++;
      },
    });

    timers.advance(500);
    watchdog.dispose();
    eq("watchdog: dispose clears timer", timers.pendingCount, 0);
    watchdog.noteBytes(500);
    eq("watchdog: noteBytes after dispose does not re-arm", timers.pendingCount, 0);
    timers.advance(5000);
    check("watchdog: no stall after dispose", stalls === 0 && !watchdog.stalled);
  }
}

async function testRunStallGuardedAttempt(): Promise<void> {
  // onProgress が一度も来ない初回接続ハング → StallTimeoutError
  {
    const timers = new FakeTimers();
    const pending = runStallGuardedAttempt(
      { stallTimeoutMs: 1000, timers },
      ({ signal }) =>
        new Promise<string>((_, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(createAbortError("attempt aborted")),
            { once: true }
          );
        })
    );

    timers.advance(999);
    await flushMicrotasks();
    let settled = false;
    pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    await flushMicrotasks();
    check("attempt: not settled before timeout", !settled);

    timers.advance(1);
    const error = await pending.then(
      () => undefined,
      (e) => e
    );
    check("attempt: initial hang throws StallTimeoutError", error instanceof StallTimeoutError);
    check(
      "attempt: stall error message mentions stalled/timeout",
      error instanceof Error && /stalled/i.test(error.message) && /1000ms/.test(error.message)
    );
    eq("attempt: timer cleaned up after stall", timers.pendingCount, 0);
  }

  // 進捗が続く間は発火せず、止まったら発火する
  {
    const timers = new FakeTimers();
    let attemptSignal!: AbortSignal;
    let reportBytes!: (bytesWritten: number) => void;

    const pending = runStallGuardedAttempt(
      { stallTimeoutMs: 1000, timers },
      ({ signal, reportBytes: report }) => {
        attemptSignal = signal;
        reportBytes = report;
        // 完了しない操作（回線が死んだまま戻らない URLSession を想定）
        return new Promise<string>(() => {});
      }
    );

    timers.advance(800);
    reportBytes(100); // deadline 1800
    timers.advance(800); // t=1600
    await flushMicrotasks();
    check("attempt: progress keeps attempt alive", !attemptSignal.aborted);

    reportBytes(200); // deadline 2600
    timers.advance(900); // t=2500
    await flushMicrotasks();
    check("attempt: second progress extends deadline", !attemptSignal.aborted);

    reportBytes(200); // 同じ値 → リセットしない（deadline 2600 のまま）
    timers.advance(100); // t=2600
    const error = await pending.then(
      () => undefined,
      (e) => e
    );
    check("attempt: repeated same bytes does not prevent stall", error instanceof StallTimeoutError);
    check("attempt: attempt signal is aborted on stall", attemptSignal.aborted);
    eq("attempt: timer cleaned up after freeze", timers.pendingCount, 0);
  }

  // 操作が signal を無視する実装でも、ストール時は待たずに打ち切る
  {
    const timers = new FakeTimers();
    const pending = runStallGuardedAttempt(
      { stallTimeoutMs: 1000, timers },
      () => new Promise<string>(() => {})
    );

    timers.advance(1000);
    const error = await pending.then(
      () => undefined,
      (e) => e
    );
    check("attempt: ignores-signal operation still rejected on stall", error instanceof StallTimeoutError);
    eq("attempt: timer cleaned up (ignores signal)", timers.pendingCount, 0);
  }

  // 成功時は結果を返し、タイマーを残さない
  {
    const timers = new FakeTimers();
    let reportBytes!: (bytesWritten: number) => void;
    let resolveRun!: (value: string) => void;

    const pending = runStallGuardedAttempt(
      { stallTimeoutMs: 1000, timers },
      ({ reportBytes: report }) => {
        reportBytes = report;
        return new Promise<string>((resolve) => {
          resolveRun = resolve;
        });
      }
    );

    timers.advance(500);
    reportBytes(10);
    timers.advance(500);
    resolveRun("done");

    const value = await pending;
    eq("attempt: returns operation result", value, "done");
    eq("attempt: timer cleaned up after success", timers.pendingCount, 0);
  }

  // 通常のエラーはそのまま伝播し、タイマーを残さない
  {
    const timers = new FakeTimers();
    const boom = new Error("server returned HTTP 404");
    const error = await runStallGuardedAttempt(
      { stallTimeoutMs: 1000, timers },
      async () => {
        throw boom;
      }
    ).then(
      () => undefined,
      (e) => e
    );
    check("attempt: non-abort error propagates unchanged", error === boom);
    eq("attempt: timer cleaned up after error", timers.pendingCount, 0);
  }

  // 外部キャンセルは即座に AbortError（ストール扱いにしない・タイマーも残さない）
  {
    const timers = new FakeTimers();
    const external = new AbortController();
    let attemptSignal!: AbortSignal;

    const pending = runStallGuardedAttempt(
      {
        stallTimeoutMs: 1000,
        externalSignal: external.signal,
        timers,
      },
      ({ signal }) => {
        attemptSignal = signal;
        return new Promise<string>((_, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(createAbortError("attempt aborted")),
            { once: true }
          );
        });
      }
    );

    eq("attempt: watchdog timer armed while running", timers.pendingCount, 1);
    external.abort();

    const error = await pending.then(
      () => undefined,
      (e) => e
    );
    check(
      "attempt: external abort throws AbortError",
      error instanceof Error && error.name === "AbortError"
    );
    check("attempt: external abort aborts attempt signal", attemptSignal.aborted);
    eq("attempt: timer cleaned up after external abort", timers.pendingCount, 0);
  }

  // 事前にキャンセル済みなら run を呼ばずに AbortError
  {
    const timers = new FakeTimers();
    const external = new AbortController();
    external.abort();
    let called = false;

    const error = await runStallGuardedAttempt(
      { stallTimeoutMs: 1000, externalSignal: external.signal, timers },
      async () => {
        called = true;
        return "never";
      }
    ).then(
      () => undefined,
      (e) => e
    );
    check("attempt: pre-aborted throws AbortError", error instanceof Error && error.name === "AbortError");
    check("attempt: pre-aborted does not call run", !called);
    eq("attempt: pre-aborted arms no timer", timers.pendingCount, 0);
  }

  // isCancelled() だけでもキャンセル扱い
  {
    const timers = new FakeTimers();
    let called = false;
    const error = await runStallGuardedAttempt(
      {
        stallTimeoutMs: 1000,
        isCancelled: () => true,
        timers,
      },
      async () => {
        called = true;
        return "never";
      }
    ).then(
      () => undefined,
      (e) => e
    );
    check("attempt: isCancelled throws AbortError", error instanceof Error && error.name === "AbortError");
    check("attempt: isCancelled does not call run", !called);
    eq("attempt: isCancelled arms no timer", timers.pendingCount, 0);
  }
}

function testIsRetryableErrors(): void {
  eq("status: 'server returned HTTP 404'", getHttpStatusFromError(new Error("server returned HTTP 404")), 404);
  eq("status: 'Playlist request failed: 403'", getHttpStatusFromError(new Error("Playlist request failed: 403")), 403);
  eq("status: 'Download failed with status 503'", getHttpStatusFromError(new Error("Download failed with status 503")), 503);
  eq("status: plain string", getHttpStatusFromError("server returned HTTP 500"), 500);
  eq("status: no status", getHttpStatusFromError(new Error("The request timed out.")), undefined);
  eq("status: out of range ignored", getHttpStatusFromError("HTTP 999"), undefined);

  check("retryable: StallTimeoutError", isRetryableDownloadError(new StallTimeoutError(1000)));
  check("retryable: FetchTimeoutError", isRetryableDownloadError(new FetchTimeoutError(1000)));
  check("not retryable: AbortError", !isRetryableDownloadError(createAbortError()));
  check(
    "not retryable: DownloadCancelledError",
    !isRetryableDownloadError(Object.assign(new Error("Download cancelled"), { name: "DownloadCancelledError" }))
  );

  check("not retryable: HTTP 404", !isRetryableDownloadError(new Error("server returned HTTP 404")));
  check("not retryable: HTTP 403", !isRetryableDownloadError(new Error("server returned HTTP 403")));
  check("not retryable: HTTP 401", !isRetryableDownloadError(new Error("server returned HTTP 401")));
  check("not retryable: playlist 403", !isRetryableDownloadError(new Error("Playlist request failed: 403")));

  check("retryable: HTTP 500", isRetryableDownloadError(new Error("server returned HTTP 500")));
  check("retryable: HTTP 503", isRetryableDownloadError(new Error("server returned HTTP 503")));
  check("retryable: HTTP 408", isRetryableDownloadError(new Error("Playlist request failed: 408")));
  check("retryable: HTTP 429", isRetryableDownloadError(new Error("Playlist request failed: 429")));

  check(
    "not retryable: file move failure",
    !isRetryableDownloadError(new Error("Failed to move downloaded file: disk error"))
  );
  check(
    "not retryable: invalid file name",
    !isRetryableDownloadError(new Error("the URL does not give a valid file name"))
  );

  check("retryable: English network timeout", isRetryableDownloadError(new Error("The request timed out.")));
  check("retryable: English network lost", isRetryableDownloadError(new Error("The network connection was lost.")));
  check("retryable: localized network error", isRetryableDownloadError(new Error("ネットワーク接続が失われました。")));
  check("retryable: generic fetch failure", isRetryableDownloadError(new TypeError("Network request failed")));

  check("signed URL auth: 401", isSignedUrlAuthError(new Error("server returned HTTP 401")));
  check("signed URL auth: 403", isSignedUrlAuthError(new Error("server returned HTTP 403")));
  check("signed URL auth: 404 is false", !isSignedUrlAuthError(new Error("server returned HTTP 404")));
  check("signed URL auth: 500 is false", !isSignedUrlAuthError(new Error("server returned HTTP 500")));
  check("signed URL auth: stall is false", !isSignedUrlAuthError(new StallTimeoutError(1000)));

  check("isAbortError: AbortError", isAbortError(createAbortError()));
  check("isAbortError: normal error", !isAbortError(new Error("boom")));
}

async function testRetryWithBackoff(): Promise<void> {
  // 初回成功
  {
    const delays: number[] = [];
    const retries: number[] = [];
    const attempts: number[] = [];

    const result = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 500,
        sleep: async (ms) => {
          delays.push(ms);
        },
        onRetry: ({ attempt }) => retries.push(attempt),
      },
      async (attempt) => {
        attempts.push(attempt);
        return "ok";
      }
    );

    eq("retry: first success result", result, "ok");
    eq("retry: first success attempts", attempts, [0]);
    eq("retry: first success no sleeps", delays, []);
    eq("retry: first success no retry callbacks", retries, []);
  }

  // ストールが続いた後に成功（バックオフは線形: 500, 1000）
  {
    const delays: number[] = [];
    const retries: number[] = [];
    const attempts: number[] = [];

    const result = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 500,
        sleep: async (ms) => {
          delays.push(ms);
        },
        onRetry: ({ attempt, maxRetries }) => retries.push(attempt * 10 + maxRetries),
      },
      async (attempt) => {
        attempts.push(attempt);
        if (attempt < 2) throw new StallTimeoutError(15_000);
        return "recovered";
      }
    );

    eq("retry: stall retries then succeeds", result, "recovered");
    eq("retry: stall attempts", attempts, [0, 1, 2]);
    eq("retry: linear backoff delays", delays, [500, 1000]);
    eq("retry: retry callbacks numbered from 1", retries, [12, 22]);
  }

  // 一時的なネットワークエラーでも再試行する
  {
    const delays: number[] = [];
    const attempts: number[] = [];

    const result = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 100,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
      async (attempt) => {
        attempts.push(attempt);
        if (attempt === 0) throw new Error("The network connection was lost.");
        return "ok";
      }
    );

    eq("retry: transient network error recovers", result, "ok");
    eq("retry: transient attempts", attempts, [0, 1]);
    eq("retry: transient delays", delays, [100]);
  }

  // 回数を使い切ったら最後のストールエラーを投げる
  {
    const delays: number[] = [];
    const attempts: number[] = [];

    const error = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 500,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
      async (attempt) => {
        attempts.push(attempt);
        throw new StallTimeoutError(12_000);
      }
    ).then(
      () => undefined,
      (e) => e
    );

    check("retry: exhausted throws StallTimeoutError", error instanceof StallTimeoutError);
    check(
      "retry: exhausted error message mentions stalled",
      error instanceof Error && /stalled/i.test(error.message)
    );
    eq("retry: exhausted attempts", attempts, [0, 1, 2]);
    eq("retry: exhausted delays", delays, [500, 1000]);
  }

  // HTTP 404 は再試行しない
  {
    const delays: number[] = [];
    const attempts: number[] = [];

    const error = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 500,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
      async (attempt) => {
        attempts.push(attempt);
        throw new Error("server returned HTTP 404");
      }
    ).then(
      () => undefined,
      (e) => e
    );

    check("retry: HTTP 404 not retried", error instanceof Error && /404/.test(error.message));
    eq("retry: HTTP 404 attempts", attempts, [0]);
    eq("retry: HTTP 404 no sleep", delays, []);
  }

  // HTTP 403 は既定では再試行しないが、再解決できるときだけ再試行する
  {
    const defaultAttempts: number[] = [];
    const defaultError = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 100,
        sleep: async () => {},
      },
      async (attempt) => {
        defaultAttempts.push(attempt);
        throw new Error("server returned HTTP 403");
      }
    ).then(
      () => undefined,
      (e) => e
    );
    check(
      "retry: HTTP 403 not retried by default",
      defaultError instanceof Error && /403/.test(defaultError.message)
    );
    eq("retry: HTTP 403 default attempts", defaultAttempts, [0]);

    const signedAttempts: number[] = [];
    const delays: number[] = [];
    const result = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 100,
        shouldRetry: (error) => isRetryableDownloadError(error) || isSignedUrlAuthError(error),
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
      async (attempt) => {
        signedAttempts.push(attempt);
        if (attempt === 0) throw new Error("server returned HTTP 403");
        return "fresh url worked";
      }
    );
    eq("retry: HTTP 403 retried when re-resolving", result, "fresh url worked");
    eq("retry: HTTP 403 re-resolve attempts", signedAttempts, [0, 1]);
    eq("retry: HTTP 403 re-resolve delays", delays, [100]);
  }

  // 外部キャンセル: 試行前なら run を呼ばない
  {
    const external = new AbortController();
    external.abort();
    const attempts: number[] = [];
    const delays: number[] = [];

    const error = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 100,
        externalSignal: external.signal,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
      async (attempt) => {
        attempts.push(attempt);
        return "never";
      }
    ).then(
      () => undefined,
      (e) => e
    );

    check("cancel: pre-aborted throws AbortError", error instanceof Error && error.name === "AbortError");
    eq("cancel: pre-aborted no attempts", attempts, []);
    eq("cancel: pre-aborted no sleep", delays, []);
  }

  // 外部キャンセル: 試行中にキャンセルされたら再試行しない
  {
    const external = new AbortController();
    const attempts: number[] = [];
    const delays: number[] = [];

    const error = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 100,
        externalSignal: external.signal,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
      async (attempt) => {
        attempts.push(attempt);
        external.abort();
        throw createAbortError();
      }
    ).then(
      () => undefined,
      (e) => e
    );

    check("cancel: mid-attempt throws AbortError", error instanceof Error && error.name === "AbortError");
    eq("cancel: mid-attempt attempts once", attempts, [0]);
    eq("cancel: mid-attempt no retry sleep", delays, []);
  }

  // 外部キャンセル: バックオフ待ちの最中にキャンセルされたら、待たずに終わる
  {
    const external = new AbortController();
    const attempts: number[] = [];
    const delays: number[] = [];

    const error = await retryWithBackoff(
      {
        maxRetries: 2,
        retryDelayMs: 100,
        externalSignal: external.signal,
        sleep: async (ms) => {
          delays.push(ms);
          external.abort();
        },
      },
      async (attempt) => {
        attempts.push(attempt);
        throw new StallTimeoutError(15_000);
      }
    ).then(
      () => undefined,
      (e) => e
    );

    check("cancel: during backoff throws AbortError", error instanceof Error && error.name === "AbortError");
    eq("cancel: during backoff attempts once", attempts, [0]);
    eq("cancel: during backoff stops after first delay", delays, [100]);
  }
}

async function testSleepWithAbort(): Promise<void> {
  {
    const pre = new AbortController();
    pre.abort();
    const error = await sleepWithAbort(10_000, pre.signal).then(
      () => undefined,
      (e) => e
    );
    check("sleepWithAbort: pre-aborted rejects AbortError", error instanceof Error && error.name === "AbortError");
  }

  {
    const controller = new AbortController();
    const started = Date.now();
    const pending = sleepWithAbort(10_000, controller.signal);
    setTimeout(() => controller.abort(), 5);
    const error = await pending.then(
      () => undefined,
      (e) => e
    );
    const elapsed = Date.now() - started;
    check("sleepWithAbort: abort mid-sleep rejects AbortError", error instanceof Error && error.name === "AbortError");
    check("sleepWithAbort: abort rejects promptly", elapsed < 1000, `elapsed=${elapsed}ms`);
  }

  {
    await sleepWithAbort(0);
    check("sleepWithAbort: zero delay resolves", true);
  }

  {
    const error = await sleepWithAbort(10_000, undefined, () => true).then(
      () => undefined,
      (e) => e
    );
    check("sleepWithAbort: isCancelled rejects AbortError", error instanceof Error && error.name === "AbortError");
  }
}

function createAbortableFetch(
  onCall: (init: RequestInit | undefined) => void
): typeof fetch {
  return ((_input: string | URL, init?: RequestInit) => {
    onCall(init);
    return new Promise<Response>((_, reject) => {
      if (init?.signal?.aborted) {
        reject(createAbortError("fetch aborted"));
        return;
      }
      init?.signal?.addEventListener(
        "abort",
        () => reject(createAbortError("fetch aborted")),
        { once: true }
      );
    });
  }) as unknown as typeof fetch;
}

async function testFetchTimeout(): Promise<void> {
  // タイムアウトで abort → FetchTimeoutError、タイマーは残らない
  {
    const timers = new FakeTimers();
    let receivedSignal: AbortSignal | undefined;
    const fetchImpl = createAbortableFetch((init) => {
      receivedSignal = init?.signal ?? undefined;
    });

    const pending = fetchWithTimeout(
      "https://example.com/video.mp4",
      { method: "GET", headers: { Range: "bytes=0-0" } },
      { timeoutMs: 1000, timers, fetchImpl }
    );

    timers.advance(1000);
    const error = await pending.then(
      () => undefined,
      (e) => e
    );

    check("fetchWithTimeout: timeout throws FetchTimeoutError", error instanceof FetchTimeoutError);
    check(
      "fetchWithTimeout: timeout message mentions timed out",
      error instanceof Error && /timed out/i.test(error.message) && /1000ms/.test(error.message)
    );
    check("fetchWithTimeout: request signal aborted on timeout", receivedSignal?.aborted === true);
    eq("fetchWithTimeout: no timer left after timeout", timers.pendingCount, 0);
  }

  // 外部キャンセルは即座に AbortError で伝播する（タイムアウトを待たない）
  {
    const timers = new FakeTimers();
    const external = new AbortController();
    let receivedSignal: AbortSignal | undefined;
    let calls = 0;
    const fetchImpl = createAbortableFetch((init) => {
      calls++;
      receivedSignal = init?.signal ?? undefined;
    });

    const pending = fetchWithTimeout(
      "https://example.com/p.m3u8",
      {},
      { timeoutMs: 1000, signal: external.signal, timers, fetchImpl }
    );

    external.abort();
    const error = await pending.then(
      () => undefined,
      (e) => e
    );

    check("fetchWithTimeout: external abort throws AbortError", error instanceof Error && error.name === "AbortError");
    check("fetchWithTimeout: external abort reached request signal", receivedSignal?.aborted === true);
    eq("fetchWithTimeout: fetch called once", calls, 1);
    eq("fetchWithTimeout: timer cleared after external abort", timers.pendingCount, 0);
  }

  // init.signal に渡した外部キャンセルも同じように連動する
  {
    const timers = new FakeTimers();
    const external = new AbortController();
    let receivedSignal: AbortSignal | undefined;
    const fetchImpl = createAbortableFetch((init) => {
      receivedSignal = init?.signal ?? undefined;
    });

    const pending = fetchWithTimeout(
      "https://example.com/p.m3u8",
      { signal: external.signal },
      { timeoutMs: 1000, timers, fetchImpl }
    );

    external.abort();
    const error = await pending.then(
      () => undefined,
      (e) => e
    );

    check("fetchWithTimeout: init.signal abort throws AbortError", error instanceof Error && error.name === "AbortError");
    check("fetchWithTimeout: init.signal abort reached request", receivedSignal?.aborted === true);
    eq("fetchWithTimeout: timer cleared after init.signal abort", timers.pendingCount, 0);
  }

  // 事前キャンセル済みなら fetch を呼ばず、タイマーも張らない
  {
    const timers = new FakeTimers();
    const external = new AbortController();
    external.abort();
    let calls = 0;
    const fetchImpl = (() => {
      calls++;
      return Promise.resolve({} as Response);
    }) as unknown as typeof fetch;

    const error = await fetchWithTimeout(
      "https://example.com/p.m3u8",
      {},
      { timeoutMs: 1000, signal: external.signal, timers, fetchImpl }
    ).then(
      () => undefined,
      (e) => e
    );

    check("fetchWithTimeout: pre-aborted throws AbortError", error instanceof Error && error.name === "AbortError");
    eq("fetchWithTimeout: pre-aborted does not call fetch", calls, 0);
    eq("fetchWithTimeout: pre-aborted arms no timer", timers.pendingCount, 0);
  }

  // 成功時は Response を返し、タイマーを残さない
  {
    const timers = new FakeTimers();
    const mockResponse = { ok: true, status: 206 } as unknown as Response;
    let calls = 0;
    const fetchImpl = ((_input: string | URL, _init?: RequestInit) => {
      calls++;
      return Promise.resolve(mockResponse);
    }) as unknown as typeof fetch;

    const response = await fetchWithTimeout(
      "https://example.com/video.mp4",
      { headers: { Range: "bytes=0-0" } },
      { timeoutMs: 1000, timers, fetchImpl }
    );

    check("fetchWithTimeout: returns response", response === mockResponse);
    eq("fetchWithTimeout: success calls fetch once", calls, 1);
    eq("fetchWithTimeout: timer cleared after success", timers.pendingCount, 0);
  }

  // タイムアウト以外の失敗はそのまま伝播し、タイマーを残さない
  {
    const timers = new FakeTimers();
    const boom = new Error("Network request failed");
    const fetchImpl = (() => Promise.reject(boom)) as unknown as typeof fetch;

    const error = await fetchWithTimeout(
      "https://example.com/video.mp4",
      {},
      { timeoutMs: 1000, timers, fetchImpl }
    ).then(
      () => undefined,
      (e) => e
    );

    check("fetchWithTimeout: non-timeout error propagates unchanged", error === boom);
    eq("fetchWithTimeout: timer cleared after fetch error", timers.pendingCount, 0);
  }

  // fetchTextWithTimeout: ヘッダー到着後の body 読み込み中の停止もタイムアウトする
  {
    const timers = new FakeTimers();
    const fetchImpl = ((_input: string | URL, init?: RequestInit) =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: () =>
          new Promise<string>((_, reject) => {
            init?.signal?.addEventListener(
              "abort",
              () => reject(createAbortError("body aborted")),
              { once: true }
            );
          }),
      } as unknown as Response)) as unknown as typeof fetch;

    const pending = fetchTextWithTimeout(
      "https://example.com/master.m3u8",
      {},
      { timeoutMs: 1000, timers, fetchImpl }
    );

    await flushMicrotasks();
    timers.advance(1000);
    const error = await pending.then(
      () => undefined,
      (e) => e
    );

    check("fetchTextWithTimeout: body stall throws FetchTimeoutError", error instanceof FetchTimeoutError);
    eq("fetchTextWithTimeout: timer cleared after body timeout", timers.pendingCount, 0);
  }

  // fetchTextWithTimeout: 成功時は response と text を返し、タイマーを残さない
  {
    const timers = new FakeTimers();
    const mockResponse = {
      ok: true,
      status: 200,
      text: () => Promise.resolve("#EXTM3U\n#EXTINF:1,\nseg.ts\n#EXT-X-ENDLIST\n"),
    } as unknown as Response;
    const fetchImpl = (() => Promise.resolve(mockResponse)) as unknown as typeof fetch;

    const result = await fetchTextWithTimeout(
      "https://example.com/master.m3u8",
      { headers: { Accept: "application/vnd.apple.mpegurl" } },
      { timeoutMs: 1000, timers, fetchImpl }
    );

    check("fetchTextWithTimeout: returns response", result.response === mockResponse);
    eq(
      "fetchTextWithTimeout: returns playlist text",
      result.text,
      "#EXTM3U\n#EXTINF:1,\nseg.ts\n#EXT-X-ENDLIST\n"
    );
    eq("fetchTextWithTimeout: timer cleared after success", timers.pendingCount, 0);
  }
}

function testWiring(): void {
  const downloadSource = readFileSync(
    fileURLToPath(new URL("../download.ts", import.meta.url)),
    "utf8"
  );
  const hlsDownloadSource = readFileSync(
    fileURLToPath(new URL("../hls-download.ts", import.meta.url)),
    "utf8"
  );

  // download.ts（直リンク動画）
  check(
    "wiring download.ts: 直リンクDLが foreground セッション",
    /createDownloadTask\([\s\S]*?sessionType:\s*"foreground"/.test(downloadSource)
  );
  check(
    "wiring download.ts: createDownloadTask に試行用 signal と onProgress を渡す",
    /createDownloadTask\([\s\S]*?signal:\s*attemptSignal[\s\S]*?onProgress:/.test(downloadSource)
  );
  check(
    "wiring download.ts: 直リンクにストールタイムアウトを適用",
    /stallTimeoutMs:\s*DIRECT_DOWNLOAD_STALL_TIMEOUT_MS/.test(downloadSource)
  );
  check(
    "wiring download.ts: 直リンクを runStallGuardedAttempt で包む",
    /runStallGuardedAttempt\(/.test(downloadSource)
  );
  check(
    "wiring download.ts: 直リンクを retryWithBackoff で再試行",
    /maxRetries:\s*DIRECT_DOWNLOAD_MAX_RETRIES/.test(downloadSource) &&
      /retryDelayMs:\s*DIRECT_DOWNLOAD_RETRY_DELAY_MS/.test(downloadSource)
  );
  check(
    "wiring download.ts: 再試行時に mediaSource から再解決",
    /canReResolve/.test(downloadSource) &&
      /isUsableMediaSource\(item\.mediaSource\)/.test(downloadSource) &&
      /resolveItemMedia\(item\)/.test(downloadSource)
  );
  check(
    "wiring download.ts: 署名付きURLの 401/403 も再解決できるなら再試行",
    /isSignedUrlAuthError\(error\)/.test(downloadSource)
  );
  check(
    "wiring download.ts: detectMediaType に abortController.signal を渡す",
    /detectMediaType\(\s*url,\s*headers,\s*getTitleMediaType\(item\.title\),\s*abortController\.signal,?\s*\)/.test(
      downloadSource
    )
  );
  check(
    "wiring download.ts: detectMediaType が fetchWithTimeout を使う",
    /fetchWithTimeout\([\s\S]*?timeoutMs:\s*FETCH_TIMEOUT_MS,\s*signal/.test(downloadSource)
  );
  check(
    "wiring download.ts: getHlsQualities がタイムアウト付き取得を使う",
    /getHlsQualities[\s\S]*?fetchTextWithTimeout/.test(downloadSource)
  );
  check(
    "wiring download.ts: プレイリスト取得が timeout + retry を使う",
    /PLAYLIST_MAX_RETRIES/.test(downloadSource) &&
      /PLAYLIST_RETRY_DELAY_MS/.test(downloadSource) &&
      /fetchTextWithTimeout\(/.test(downloadSource)
  );
  check(
    "wiring download.ts: 生の fetch( を直接呼ばない",
    !/\bfetch\s*\(/.test(downloadSource)
  );

  // hls-download.ts（HLS 並列セグメント）
  check(
    "wiring hls-download.ts: セグメントが foreground セッション",
    /createDownloadTask\([\s\S]*?sessionType:\s*"foreground"/.test(hlsDownloadSource)
  );
  check(
    "wiring hls-download.ts: セグメントにストールタイムアウトを適用",
    /stallTimeoutMs:\s*HLS_SEGMENT_STALL_TIMEOUT_MS/.test(hlsDownloadSource) &&
      /runStallGuardedAttempt\(/.test(hlsDownloadSource)
  );
  check(
    "wiring hls-download.ts: onProgress でストール監視に進捗を渡す",
    /onProgress:\s*\(\{\s*bytesWritten\s*\}\)\s*=>\s*\{\s*reportBytes\(bytesWritten\);/.test(
      hlsDownloadSource
    )
  );
  check(
    "wiring hls-download.ts: retryWithBackoff で再試行する",
    /retryWithBackoff\(/.test(hlsDownloadSource)
  );
  check(
    "wiring hls-download.ts: ストール時はリトライログを出す",
    /stall timeout, retrying/.test(hlsDownloadSource)
  );
  check(
    "wiring hls-download.ts: 並列数 4 を維持",
    /HLS_SEGMENT_CONCURRENCY\s*=\s*4/.test(hlsDownloadSource)
  );
  check(
    "wiring hls-download.ts: 生の fetch( を直接呼ばない",
    !/\bfetch\s*\(/.test(hlsDownloadSource)
  );
}

async function main(): Promise<void> {
  testConstants();
  testStallWatchdog();
  await testRunStallGuardedAttempt();
  testIsRetryableErrors();
  await testRetryWithBackoff();
  await testSleepWithAbort();
  await testFetchTimeout();
  testWiring();

  if (failures.length > 0) {
    console.error(`\n${failures.length} failed, ${passed} passed`);
    throw new Error(`${failures.length} download-resilience test(s) failed`);
  }

  console.log(`All ${passed} download-resilience checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
