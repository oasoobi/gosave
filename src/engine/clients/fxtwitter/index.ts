import { FxTwitterApiError } from "./errors";
import type { FxTwitterStatus } from "./types";

export type {
  FxTwitterAuthor,
  FxTwitterFormat,
  FxTwitterMedia,
  FxTwitterMediaContainer,
  FxTwitterStatus,
  FxTwitterStatusResponse,
} from "./types";
export { FxTwitterApiError } from "./errors";

export const FXEMBED_API_BASE_URL = "https://api.fxtwitter.com";
export const FXEMBED_USER_AGENT = "GoSave/1.0";
export const DEFAULT_FXTWITTER_TIMEOUT_MS = 15000;

export const FXTWITTER_PRIVATE_MESSAGE =
  "このポストは非公開・削除済み、または取得できない状態です。";
export const FXTWITTER_NOT_FOUND_MESSAGE =
  "ポストが見つかりませんでした。削除された可能性があります。";
export const FXTWITTER_RETRY_LATER_MESSAGE =
  "Xの動画を取得できませんでした。しばらくしてから再度お試しください。";
export const FXTWITTER_RATE_LIMITED_MESSAGE =
  "Xの動画を取得できませんでした。リクエストが集中しています。しばらくしてから再度お試しください。";
export const FXTWITTER_NETWORK_MESSAGE =
  "Xの動画を取得できませんでした。ネットワーク接続を確認してください。";
export const FXTWITTER_TIMEOUT_MESSAGE =
  "Xの動画を取得できませんでした。時間内に応答がありませんでした。しばらくしてから再度お試しください。";
export const FXTWITTER_INVALID_RESPONSE_MESSAGE =
  "Xから正しい応答が返りませんでした。しばらくしてから再度お試しください。";

export interface FxTwitterClientConfig {
  /** 既定は https://api.fxtwitter.com */
  baseUrl?: string;
  /** テスト用に差し替えられる fetch（未指定なら呼び出し時のグローバル fetch） */
  fetchImpl?: typeof fetch;
  /** タイムアウト（ミリ秒、既定 15000） */
  timeoutMs?: number;
  /** 既定は "GoSave/1.0"（FxEmbed のドキュメントに合わせる） */
  userAgent?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toJapaneseApiError(
  code: number,
  serverMessage: string,
): FxTwitterApiError {
  const normalized = serverMessage.toUpperCase();

  if (
    code === 401 ||
    code === 403 ||
    normalized.includes("PRIVATE_TWEET")
  ) {
    return new FxTwitterApiError(FXTWITTER_PRIVATE_MESSAGE, { code });
  }

  if (code === 404 || normalized.includes("NOT_FOUND")) {
    return new FxTwitterApiError(FXTWITTER_NOT_FOUND_MESSAGE, { code });
  }

  if (code === 429) {
    return new FxTwitterApiError(FXTWITTER_RATE_LIMITED_MESSAGE, { code });
  }

  if (code >= 500 || normalized.includes("API_FAIL")) {
    return new FxTwitterApiError(FXTWITTER_RETRY_LATER_MESSAGE, { code });
  }

  return new FxTwitterApiError(
    serverMessage
      ? `Xの動画を取得できませんでした（code ${code}: ${serverMessage}）。`
      : `Xの動画を取得できませんでした（code ${code}）。`,
    { code },
  );
}

/**
 * FxEmbed API v2 クライアント。
 * API キー・ログイン不要。User-Agent: GoSave/1.0 を付けて
 * GET https://api.fxtwitter.com/2/status/<id> を呼ぶ。
 */
export function createFxTwitterClient(config: FxTwitterClientConfig = {}) {
  const baseUrl = (config.baseUrl ?? FXEMBED_API_BASE_URL).replace(/\/+$/, "");
  const fetchImpl: typeof fetch =
    config.fetchImpl ?? ((input, init) => fetch(input, init));
  const userAgent = config.userAgent?.trim() || FXEMBED_USER_AGENT;
  const timeoutMs =
    typeof config.timeoutMs === "number" &&
    Number.isFinite(config.timeoutMs) &&
    config.timeoutMs > 0
      ? config.timeoutMs
      : DEFAULT_FXTWITTER_TIMEOUT_MS;

  /**
   * ポスト1件の情報を取得して `status` を返す。
   * HTTP ステータスと JSON の code の両方を見て、日本語のエラーメッセージで失敗させる。
   */
  async function getStatus(statusId: string): Promise<FxTwitterStatus> {
    const id = typeof statusId === "string" ? statusId.trim() : "";

    if (!/^\d+$/.test(id)) {
      throw new FxTwitterApiError(FXTWITTER_INVALID_RESPONSE_MESSAGE);
    }

    const url = `${baseUrl}/2/status/${id}`;
    const headers: Record<string, string> = {
      "User-Agent": userAgent,
      Accept: "application/json",
    };

    // AbortSignal.timeout は Hermes / RN で使えないことがあるので
    // AbortController + setTimeout でタイムアウトさせる。
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller?.abort();
        reject(new FxTwitterApiError(FXTWITTER_TIMEOUT_MESSAGE));
      }, timeoutMs);
    });

    let response: Response;

    try {
      response = await Promise.race([
        fetchImpl(url, {
          method: "GET",
          headers,
          signal: controller?.signal,
        }),
        timeoutPromise,
      ]);
    } catch (error) {
      if (error instanceof FxTwitterApiError) throw error;

      throw new FxTwitterApiError(
        timedOut ? FXTWITTER_TIMEOUT_MESSAGE : FXTWITTER_NETWORK_MESSAGE,
      );
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }

    let text: string;

    try {
      text = await response.text();
    } catch {
      throw new FxTwitterApiError(FXTWITTER_INVALID_RESPONSE_MESSAGE);
    }

    let json: unknown;

    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }

    const record = isRecord(json) ? json : undefined;
    const jsonCode =
      record && typeof record.code === "number" ? record.code : undefined;
    // HTTP がエラーなら JSON の code を優先し、無ければ HTTP ステータスを使う
    const code =
      jsonCode !== undefined && jsonCode !== 200 ? jsonCode : response.status;
    const serverMessage =
      record && typeof record.message === "string" ? record.message : "";

    if (response.status === 200 && code === 200) {
      const rawStatus = record?.status;

      if (!isRecord(rawStatus)) {
        throw new FxTwitterApiError(FXTWITTER_INVALID_RESPONSE_MESSAGE, {
          code,
        });
      }

      const type = typeof rawStatus.type === "string" ? rawStatus.type : "";

      if (type === "tombstone") {
        throw new FxTwitterApiError(FXTWITTER_PRIVATE_MESSAGE, { code });
      }

      return rawStatus as unknown as FxTwitterStatus;
    }

    throw toJapaneseApiError(code, serverMessage);
  }

  return { getStatus };
}

export type FxTwitterClient = ReturnType<typeof createFxTwitterClient>;
