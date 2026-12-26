import {
  EcloudApiError,
  EcloudEmptyUrlError,
  EcloudNotFoundError,
} from "./errors";
import { isRecord, parseEcloudLandingPage, parseEcloudResource, textOf } from "./resource";
import type { EcloudLoginData, EcloudResource } from "./types";

export {
  EcloudApiError,
  EcloudEmptyUrlError,
  EcloudNotFoundError,
} from "./errors";
export {
  parseEcloudLandingPage,
  parseEcloudResource,
  type ParseEcloudResourceOptions,
  type ParsedEcloudLandingPage,
} from "./resource";
export type {
  EcloudEnvelope,
  EcloudLandingPageData,
  EcloudLoginData,
  EcloudRawResource,
  EcloudResource,
} from "./types";

/**
 * Ecloud の共有リンク用クライアント。
 *
 * 公開リポジトリ funchan666/Glamo の実装（APIClient.swift）に合わせた手順:
 * 1. POST /app-api/member/auth/app_tourist_login でゲストログインし accessToken を得る
 *    （deviceCode = 端末ごとのランダムID、source = packageName、uniqueId = 公開IPv4 または空）
 * 2. 以降の land-page API に Authorization: Bearer <accessToken> と packageName を付ける
 * 3. 有効期限切れ（expiresTime）や 401 のときは再ログインして1回だけやり直す
 *
 * 署名キーやアプリシークレットは使わない（Glamo にも署名処理はありません）。
 */

export const ECLOUD_BASE_URL = "https://rnzxsw.ecloud.website";
/** Ecloud アプリの登録名（Glamo.xcconfig の GLAMO_SERVICE_PACKAGE_NAME） */
export const ECLOUD_PACKAGE_NAME = "website.ecloudapp.drivefiles";

const ECLOUD_LOGIN_PATH = "/app-api/member/auth/app_tourist_login";
const ECLOUD_LANDING_INFO_PATH = "/app-api/flow/land-page/info_by_links";
const ECLOUD_LANDING_PAGE_PATH = "/app-api/flow/land-page/list_by_links_page";

const TOKEN_REFRESH_BUFFER_MS = 60_000;
export const DEFAULT_ECLOUD_PAGE_SIZE = 20;

const INVALID_RESPONSE_MESSAGE =
  "Ecloudから正しい応答が返りませんでした。しばらくしてから再度お試しください。";
const NETWORK_ERROR_MESSAGE =
  "Ecloudの動画を取得できませんでした。ネットワーク接続を確認してください。";
const LOGIN_FAILED_MESSAGE =
  "Ecloudのゲストログインに失敗しました。しばらくしてから再度お試しください。";

export interface EcloudClientConfig {
  /** 既定は https://rnzxsw.ecloud.website */
  baseUrl?: string;
  /** 既定は website.ecloudapp.drivefiles */
  packageName?: string;
  /** テスト用に差し替えられる fetch（未指定なら呼び出し時のグローバル fetch） */
  fetchImpl?: typeof fetch;
  /** ゲストログインに使う端末ID（未指定ならランダムな UUID） */
  deviceCode?: string;
  /** ゲストログインの uniqueId（Glamo は公開 IPv4 を入れるが空でも可） */
  uniqueId?: string;
  /** 現在時刻（テスト用。既定は Date.now） */
  now?: () => number;
}

export interface EcloudSession {
  accessToken: string;
  userId: string;
  /** トークン有効期限（UNIX ミリ秒）。サーバーが返さなければ undefined */
  expiresAt?: number;
}

export interface EcloudGetLandingPageParams {
  /** 1始まり */
  pageNo?: number;
  pageSize?: number;
}

export interface EcloudLandingPageResult {
  list: EcloudResource[];
  total?: number;
}

type EcloudEnvelopeShape = {
  code: number;
  msg?: string;
  data: unknown;
};

function parseEnvelope(json: unknown): EcloudEnvelopeShape | null {
  if (!isRecord(json)) return null;
  const code = json.code;
  if (typeof code !== "number" || !Number.isFinite(code)) return null;
  const msg = typeof json.msg === "string" ? json.msg : undefined;
  return { code, msg, data: json.data };
}

function normalizePositiveInt(
  value: number | undefined,
  fallback: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const int = Math.trunc(value);
  return int >= 1 ? int : fallback;
}

function generateDeviceCode(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } })
    .crypto;
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  const part = () =>
    Math.floor(Math.random() * 0x100000000)
      .toString(16)
      .padStart(8, "0");
  return `${part()}-${part()}-${part()}-${part()}`;
}

function parseExpiresAt(value: unknown): number | undefined {
  const amount =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value.trim())
        : NaN;
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
}

export function createEcloudClient(config: EcloudClientConfig = {}) {
  const baseUrl = (config.baseUrl ?? ECLOUD_BASE_URL).replace(/\/+$/, "");
  const packageName = config.packageName?.trim() || ECLOUD_PACKAGE_NAME;
  const fetchImpl: typeof fetch =
    config.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = config.now ?? (() => Date.now());
  const deviceCode = config.deviceCode?.trim() || generateDeviceCode();
  const uniqueId = config.uniqueId ?? "";

  let session: EcloudSession | null = null;
  let loginTask: Promise<EcloudSession> | null = null;

  function isExpired(active: EcloudSession): boolean {
    return (
      typeof active.expiresAt === "number" &&
      now() >= active.expiresAt - TOKEN_REFRESH_BUFFER_MS
    );
  }

  async function readJson(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  /** ゲストログイン。同時呼び出しは同じログイン処理を共有する */
  function login(): Promise<EcloudSession> {
    if (loginTask) return loginTask;

    const task = (async (): Promise<EcloudSession> => {
      const body = JSON.stringify({ deviceCode, source: packageName, uniqueId });

      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}${ECLOUD_LOGIN_PATH}`, {
          method: "POST",
          headers: {
            Accept: "application/json, text/plain, */*",
            "Content-Type": "application/json",
          },
          body,
        });
      } catch {
        throw new EcloudApiError(NETWORK_ERROR_MESSAGE);
      }

      const json = await readJson(response);
      const envelope = parseEnvelope(json);
      const httpSuccess = response.status >= 200 && response.status < 300;

      if (!httpSuccess) {
        if (response.status === 401 || response.status === 403) {
          throw new EcloudApiError(LOGIN_FAILED_MESSAGE, {
            code: response.status,
          });
        }
        throw new EcloudApiError(
          `Ecloudへの接続に失敗しました（HTTP ${response.status}）。しばらくしてから再度お試しください。`,
          { code: response.status },
        );
      }

      if (!envelope) throw new EcloudApiError(INVALID_RESPONSE_MESSAGE);
      if (envelope.code !== 0) {
        throw new EcloudApiError(LOGIN_FAILED_MESSAGE, {
          code: envelope.code,
          serverMessage: envelope.msg,
        });
      }

      const data = isRecord(envelope.data)
        ? (envelope.data as EcloudLoginData)
        : undefined;
      const accessToken = textOf(data?.accessToken);
      const userId = textOf(data?.userId);
      if (!accessToken || !userId) {
        throw new EcloudApiError(LOGIN_FAILED_MESSAGE);
      }

      const next: EcloudSession = {
        accessToken,
        userId,
        expiresAt: parseExpiresAt(data?.expiresTime),
      };
      session = next;
      return next;
    })();

    loginTask = task;
    return task.finally(() => {
      if (loginTask === task) loginTask = null;
    });
  }

  async function ensureSession(): Promise<EcloudSession> {
    if (session && !isExpired(session)) return session;
    return login();
  }

  /**
   * Bearer トークン付き GET。HTTP 401 またはエンベロープの code 401 なら
   * 同じトークンを使っていたときだけ再ログインして1回だけやり直す。
   */
  async function authedGet<T>(
    path: string,
    params: Record<string, string>,
    allowRetry: boolean,
  ): Promise<T> {
    const active = await ensureSession();

    const url = new URL(`${baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }

    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json, text/plain, */*",
          Authorization: `Bearer ${active.accessToken}`,
        },
      });
    } catch {
      throw new EcloudApiError(NETWORK_ERROR_MESSAGE);
    }

    const httpSuccess = response.status >= 200 && response.status < 300;
    const json = await readJson(response);
    const envelope = parseEnvelope(json);

    if (
      response.status === 401 ||
      (httpSuccess && envelope?.code === 401)
    ) {
      if (allowRetry) {
        // 同じトークンを使っていたときだけ捨てる。並行リクエストがすでに
        // 再ログイン済みなら、その新しいトークンをそのまま使う。
        if (session?.accessToken === active.accessToken) session = null;
        await ensureSession();
        return authedGet<T>(path, params, false);
      }
      throw new EcloudApiError(
        "Ecloudの接続期限が切れました。時間をおいて再度お試しください。",
        { code: 401 },
      );
    }

    if (!httpSuccess) {
      throw new EcloudApiError(
        `Ecloudへの接続に失敗しました（HTTP ${response.status}）。しばらくしてから再度お試しください。`,
        { code: response.status, serverMessage: envelope?.msg },
      );
    }

    if (!envelope) throw new EcloudApiError(INVALID_RESPONSE_MESSAGE);

    if (envelope.code !== 0) {
      const serverMessage = envelope.msg ?? "";
      throw new EcloudApiError(
        serverMessage
          ? `Ecloudの動画を取得できませんでした（code ${envelope.code}: ${serverMessage}）`
          : `Ecloudの動画を取得できませんでした（code ${envelope.code}）`,
        { code: envelope.code, serverMessage },
      );
    }

    return (envelope.data ?? null) as T;
  }

  /**
   * 共有コード（externalLinks）の詳細を取得する。
   * 見つからない場合（data: null）は null を返す。
   */
  async function getLandingInfo(
    linkId: string,
  ): Promise<EcloudResource | null> {
    const id = linkId.trim();
    if (!id) return null;

    const data = await authedGet<unknown>(
      ECLOUD_LANDING_INFO_PATH,
      {
        externalLinks: id,
        password: "",
        packageName,
      },
      true,
    );

    if (data === null || data === undefined) return null;

    const resource = parseEcloudResource(data, { requestedId: id });
    if (!resource) throw new EcloudApiError(INVALID_RESPONSE_MESSAGE);
    return resource;
  }

  /** 共有フォルダの中身を1ページ取得する */
  async function getLandingPage(
    linkId: string,
    params: EcloudGetLandingPageParams = {},
  ): Promise<EcloudLandingPageResult> {
    const id = linkId.trim();
    if (!id) return { list: [] };

    const pageNo = normalizePositiveInt(params.pageNo, 1);
    const pageSize = normalizePositiveInt(
      params.pageSize,
      DEFAULT_ECLOUD_PAGE_SIZE,
    );

    const data = await authedGet<unknown>(
      ECLOUD_LANDING_PAGE_PATH,
      {
        externalLinks: id,
        pageNo: String(pageNo),
        pageSize: String(pageSize),
        packageName,
      },
      true,
    );

    const parsed = parseEcloudLandingPage(data);
    if (!parsed) throw new EcloudApiError(INVALID_RESPONSE_MESSAGE);
    return parsed;
  }

  /**
   * 再生・ダウンロード直前に info_by_links を叩き、その時点の直リンクを返す。
   * 優先順位は Glamo の再生と同じ m3u8Url → fileUrl → originUrl。
   */
  async function resolvePlaybackUrl(linkId: string): Promise<string> {
    const resource = await getLandingInfo(linkId);
    if (!resource) throw new EcloudNotFoundError();

    const url = resource.m3u8Url ?? resource.fileUrl ?? resource.originUrl;
    if (!url) throw new EcloudEmptyUrlError();
    return url;
  }

  return {
    login,
    getLandingInfo,
    getLandingPage,
    resolvePlaybackUrl,
  };
}

export type EcloudClient = ReturnType<typeof createEcloudClient>;

let defaultEcloudClient: EcloudClient | null = null;

/** アプリ内で共有する Ecloud クライアント（ゲストトークンの使い回し用） */
export function getDefaultEcloudClient(): EcloudClient {
  if (!defaultEcloudClient) {
    defaultEcloudClient = createEcloudClient();
  }
  return defaultEcloudClient;
}
