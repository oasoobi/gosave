import type { ScrapeDocument, CapturedResponse } from "@/engine/types";
import type {
  WebViewLoader,
  WebViewLoadOptions,
} from "@/engine/webview-loader";

export interface WebViewJob {
  id: number;
  url: string;
  captureUrlIncludes: string;
}

interface Pending {
  job: WebViewJob;
  responses: CapturedResponse[];
  cookie: string;
  timeoutMs: number;
  resolve: (doc: ScrapeDocument) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

type JobListener = (job: WebViewJob | null) => void;

const DEFAULT_TIMEOUT_MS = 30000;

export class ReactNativeWebViewLoader implements WebViewLoader {
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  private listener: JobListener | null = null;
  private pending: Pending | null = null;

  /** ScrapeWebViewHost から呼ばれる */
  subscribe(listener: JobListener): () => void {
    this.listener = listener;

    return () => {
      if (this.listener === listener) this.listener = null;
    };
  }

  load(
    url: URL,
    options: WebViewLoadOptions,
  ): Promise<ScrapeDocument> {
    // WebViewは1つなので、同時に1件ずつ順番に処理する
    const run = () => this.run(url, options);
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private run(
    url: URL,
    options: WebViewLoadOptions,
  ): Promise<ScrapeDocument> {
    if (!this.listener) {
      return Promise.reject(
        new Error("ScrapeWebViewHost is not mounted"),
      );
    }

    return new Promise<ScrapeDocument>((resolve, reject) => {
      const job: WebViewJob = {
        id: this.nextId++,
        url: url.toString(),
        captureUrlIncludes: options.captureUrlIncludes,
      };

      const pending: Pending = {
        job,
        responses: [],
        cookie: "",
        timeoutMs: options.timeout ?? DEFAULT_TIMEOUT_MS,
        resolve,
        reject,
        timer: null,
      };

      this.pending = pending;
      this.armTimeout(pending);
      this.listener?.(job);
    });
  }

  /**
   * 応答が届くたびにタイマーを張り直す（無通信のまま止まったときだけタイムアウト）。
   * 応答が1件でも取れていたら、それを渡して呼び出し側で判断させる
   * （ページネーションやサブフォルダの途中なら、Extractor側が取りこぼしとしてエラーにする）。
   */
  private armTimeout(pending: Pending): void {
    if (pending.timer) clearTimeout(pending.timer);
    pending.timer = setTimeout(() => {
      if (this.pending !== pending) return;

      if (pending.responses.length > 0) {
        this.finish(pending.job.id, null);
      } else {
        this.finish(
          pending.job.id,
          new Error(`WebView timeout: ${new URL(pending.job.url).hostname}`),
        );
      }
    }, pending.timeoutMs);
  }

  /** WebViewの onMessage から呼ばれる */
  handleMessage(jobId: number, data: string): void {
    const pending = this.pending;
    if (!pending || pending.job.id !== jobId) return;

    let message: unknown;

    try {
      message = JSON.parse(data);
    } catch {
      return;
    }

    if (typeof message !== "object" || message === null) return;
    const type = (message as { type?: unknown }).type;

    // 注入スクリプトがすべての取得を終えた合図
    if (type === "complete") {
      this.finish(jobId, null);
      return;
    }

    if (type !== "response") return;

    const { url, status, body, cookie } = message as CapturedResponse & {
      cookie?: string;
    };

    pending.responses.push({ url, status, body });

    // 応答を横取りした時点の document.cookie を保持する
    if (typeof cookie === "string" && cookie) {
      pending.cookie = cookie;
    }

    this.armTimeout(pending);
  }

  handleError(jobId: number, message: string): void {
    this.finish(jobId, new Error(message));
  }

  private finish(jobId: number, error: Error | null): void {
    const pending = this.pending;
    if (!pending || pending.job.id !== jobId) return;

    if (pending.timer) clearTimeout(pending.timer);
    this.pending = null;
    this.listener?.(null);

    if (error) {
      pending.reject(error);
      return;
    }

    pending.resolve({
      url: pending.job.url,
      html: "",
      title: "",
      mode: "webview",
      responses: pending.responses,
      cookies: parseCookies(pending.cookie),
    });
  }
}

function parseCookies(raw: string): Record<string, string> {
  const result: Record<string, string> = {};

  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;

    const key = part.slice(0, index).trim();
    if (key) result[key] = part.slice(index + 1).trim();
  }

  return result;
}
