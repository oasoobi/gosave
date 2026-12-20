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
  resolve: (doc: ScrapeDocument) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

type JobListener = (job: WebViewJob | null) => void;

/** 応答bodyの metadata.hasNextPage が true なら、続きのページが来る */
function hasNextPage(body: string): boolean {
  try {
    const json = JSON.parse(body) as {
      metadata?: { hasNextPage?: unknown };
    };
    return json?.metadata?.hasNextPage === true;
  } catch {
    return false;
  }
}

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

      const timer = setTimeout(() => {
        const pending = this.pending;
        if (!pending || pending.job.id !== job.id) return;

        // 応答が1件でも取れていたら、それを渡して呼び出し側で判断させる
        // (ページネーションの途中なら、Extractor側が取りこぼしとしてエラーにする)
        if (pending.responses.length > 0) {
          this.finish(job.id, null);
        } else {
          this.finish(
            job.id,
            new Error(`WebView timeout: ${url.hostname}`),
          );
        }
      }, options.timeout ?? 30000);

      this.pending = {
        job,
        responses: [],
        cookie: "",
        resolve,
        reject,
        timer,
      };
      this.listener?.(job);
    });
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

    if (
      typeof message !== "object" ||
      message === null ||
      (message as { type?: unknown }).type !== "response"
    ) {
      return;
    }

    const { url, status, body, cookie } = message as CapturedResponse & {
      cookie?: string;
    };

    // 2xxが既に取れている状態で届いた非2xxは、ページ送りの失敗とみなす
    const hadOk = pending.responses.some(
      (r) => r.status >= 200 && r.status < 300,
    );

    pending.responses.push({ url, status, body });

    // 応答を横取りした時点の document.cookie を保持する
    if (typeof cookie === "string" && cookie) {
      pending.cookie = cookie;
    }

    if (status >= 200 && status < 300) {
      // 続きのページがある間は待つ。最後のページ(または metadata なし)で完了
      if (!hasNextPage(body)) {
        this.finish(jobId, null);
      }
      return;
    }

    if (hadOk) {
      // 続きの取得に失敗。待ち続けず、取れた分を渡して呼び出し側で判断させる
      this.finish(jobId, null);
    }
  }

  handleError(jobId: number, message: string): void {
    this.finish(jobId, new Error(message));
  }

  private finish(jobId: number, error: Error | null): void {
    const pending = this.pending;
    if (!pending || pending.job.id !== jobId) return;

    clearTimeout(pending.timer);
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
