import {
  isLinkexTokenExpired,
  type LinkexAuthStatus,
} from "../../../lib/linkex-auth-rules";
import { LinkexApiError, LinkexEmptyUrlError } from "./errors";
import {
  buildLinkexRequestHeaders,
  LINKEX_BASE_URL,
  type LinkexRequestAuth,
} from "./headers";
import type {
  LinkexContentData,
  LinkexContentResponse,
  LinkexFile,
  LinkexFileResponse,
} from "./types";

export type {
  LinkexContentData,
  LinkexContentItem,
  LinkexFile,
  LinkexPagination,
} from "./types";
export {
  buildLinkexHeaders,
  buildLinkexRequestHeaders,
  LINKEX_BASE_URL,
  LINKEX_WEB_ORIGIN,
  type LinkexRequestAuth,
  type LinkexRequestHeadersOptions,
} from "./headers";
export { md5Hex } from "./md5";
export {
  buildLinkexSignedHeaders,
  LINKEX_SIGN_KEY_ENV,
  resolveLinkexSignKey,
  type LinkexSignInput,
} from "./sign";
export {
  LINKEX_SIGN_KEY_MISSING_MESSAGE,
  LinkexApiError,
  LinkexEmptyUrlError,
  LinkexSignKeyMissingError,
} from "./errors";

export interface LinkexClientConfig {
  /** 既定は https://prod.linkex.io */
  baseUrl?: string;
  /** テスト用に差し替えられる fetch（未指定なら呼び出し時のグローバル fetch） */
  fetchImpl?: typeof fetch;
  /**
   * 保存済みトークンの Authorization（`Bearer <token>`）をここから渡す。
   * 未ログインなら undefined（保存トークンが無いときはヘッダを付けない）。
   */
  auth?: LinkexRequestAuth | (() => LinkexRequestAuth | undefined);
  /**
   * 保存済みの Linkex ログイン状態。未指定なら auth の Authorization から判定する
   * （Authorization 無し = 未ログイン、JWT の exp 切れ = 期限切れ）。
   */
  authStatus?: () => LinkexAuthStatus;
  /**
   * リクエスト署名のキー。未指定なら環境変数 EXPO_PUBLIC_LINKEX_SIGN_KEY を見る。
   * 署名必須の API（/file/get と token/refresh）をキー未設定で呼ぶと
   * LinkexSignKeyMissingError を投げる（署名不要の share/get/content はキー無しでも動く）。
   */
  signKey?: string;
}

export interface LinkexGetContentParams {
  shareToken: string;
  /** サブフォルダ取得時のみ指定。ルートは省略 */
  parentId?: string;
  /** 1始まり */
  page?: number;
  pageSize?: number;
  needParents?: boolean;
}

export interface LinkexGetFileParams {
  shareToken: string;
  fileId: string;
}

export interface LinkexDirectUrl {
  url: string;
  file: LinkexFile;
}

export interface LinkexTokenRefreshResult {
  accessToken: string;
  refreshToken: string;
}

export interface LinkexRefreshTokenOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  signKey?: string;
}

const LINKEX_REFRESH_PATH = "/api/auth/v1/token/refresh";

const LINKEX_LOGIN_REQUIRED_MESSAGE =
  "Linkexのログインが必要です。設定画面の「Linkex にログイン」からログインしてください。";

const LINKEX_INVALID_RESPONSE_MESSAGE =
  "Linkexから正しい応答が返りませんでした。しばらくしてから再度お試しください。";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLinkexAuthErrorCode(code: number): boolean {
  return code === 401 || code === 403;
}

function toJapaneseApiError(
  code: number,
  serverMessage: string,
): LinkexApiError {
  if (isLinkexAuthErrorCode(code)) {
    return new LinkexApiError(LINKEX_LOGIN_REQUIRED_MESSAGE, {
      code,
      serverMessage,
    });
  }

  if (code === 400002) {
    return new LinkexApiError(
      "Linkexの動画を取得できませんでした（code 400002）。アプリの更新が必要な可能性があります。",
      { code, serverMessage },
    );
  }

  return new LinkexApiError(
    serverMessage
      ? `Linkexの動画を取得できませんでした（code ${code}: ${serverMessage}）`
      : `Linkexの動画を取得できませんでした（code ${code}）`,
    { code, serverMessage },
  );
}

export function createLinkexClient(config: LinkexClientConfig = {}) {
  const baseUrl = (config.baseUrl ?? LINKEX_BASE_URL).replace(/\/+$/, "");
  const fetchImpl: typeof fetch =
    config.fetchImpl ?? ((input, init) => fetch(input, init));

  function resolveAuth(): LinkexRequestAuth | undefined {
    const auth = config.auth;
    if (typeof auth === "function") {
      try {
        return auth();
      } catch {
        return undefined;
      }
    }
    return auth;
  }

  /**
   * 未ログイン / 期限切れ / 有効 を判定する。
   * authStatus が渡されていればそれを優先し、無ければ auth の Authorization から判定する。
   */
  function resolveAuthStatus(): LinkexAuthStatus {
    if (config.authStatus) {
      try {
        return config.authStatus();
      } catch {
        // 状態の取得に失敗したら auth の値から判定する
      }
    }

    const auth = resolveAuth();
    const authorization =
      typeof auth?.authorization === "string" ? auth.authorization.trim() : "";

    if (!authorization) return "missing";
    return isLinkexTokenExpired(authorization) ? "expired" : "active";
  }

  /**
   * `/file/get` が code: 0 でも url が空のときの利用者向けエラー。
   * ログイン状態に応じて「未ログイン」「期限切れ」「再ログイン」を出し分ける。
   */
  function emptyDirectUrlError(): LinkexEmptyUrlError {
    const status = resolveAuthStatus();

    if (status === "missing") {
      return new LinkexEmptyUrlError(
        "Linkexの動画URLを取得できませんでした。設定画面の「Linkex にログイン」からログインしてください。",
      );
    }

    if (status === "expired") {
      return new LinkexEmptyUrlError(
        "Linkexのログイン期限が切れている可能性があります。設定画面から再ログインしてください。",
      );
    }

    return new LinkexEmptyUrlError(
      "Linkexの動画URLを取得できませんでした。設定画面から再ログインするか、時間をおいて再度お試しください。",
    );
  }

  async function request<T>(
    path: string,
    params: Record<string, string | undefined>,
    options: { signed?: boolean } = {},
  ): Promise<T> {
    const url = new URL(`${baseUrl}${path}`);

    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, value);
      }
    }

    // 署名は実際に送る URL の pathname + search（クエリ込み）に対して計算する。
    // 署名キー未設定ならここで LinkexSignKeyMissingError（fetch はしない）。
    const headers = buildLinkexRequestHeaders(
      {
        method: "GET",
        path: `${url.pathname}${url.search}`,
        signed: options.signed === true,
        signKey: config.signKey,
      },
      resolveAuth(),
    );

    let response: Response;

    try {
      response = await fetchImpl(url.toString(), {
        method: "GET",
        headers,
      });
    } catch {
      throw new LinkexApiError(
        "Linkexの動画を取得できませんでした。ネットワーク接続を確認してください。",
      );
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new LinkexApiError(LINKEX_LOGIN_REQUIRED_MESSAGE, {
          code: response.status,
        });
      }

      throw new LinkexApiError(
        `Linkexへの接続に失敗しました（HTTP ${response.status}）。しばらくしてから再度お試しください。`,
      );
    }

    let json: unknown;

    try {
      json = await response.json();
    } catch {
      throw new LinkexApiError(LINKEX_INVALID_RESPONSE_MESSAGE);
    }

    if (!isRecord(json) || typeof json.code !== "number") {
      throw new LinkexApiError(LINKEX_INVALID_RESPONSE_MESSAGE);
    }

    if (json.code !== 0) {
      const serverMessage =
        typeof json.message === "string" ? json.message : "";
      throw toJapaneseApiError(json.code, serverMessage);
    }

    return json as unknown as T;
  }

  /** 共有ルート・フォルダの中身を1ページ取得する（code !== 0 は例外・署名不要） */
  async function getContent(
    params: LinkexGetContentParams,
  ): Promise<LinkexContentData> {
    const response = await request<LinkexContentResponse>(
      "/api/drive/v1/share/get/content",
      {
        share_token: params.shareToken,
        parent_id: params.parentId,
        page: String(params.page ?? 1),
        page_size: String(params.pageSize ?? 20),
        need_parents: params.needParents ? "true" : undefined,
      },
    );

    const data = (response as { data?: unknown }).data;

    if (
      !isRecord(data) ||
      !Array.isArray((data as { list?: unknown }).list)
    ) {
      throw new LinkexApiError(LINKEX_INVALID_RESPONSE_MESSAGE);
    }

    return data as unknown as LinkexContentData;
  }

  /**
   * ファイル詳細を取得する（code !== 0 は例外）。
   * /file/get は Authorization に加えて X-LinkInflu-Ts / X-LinkInflu-Sign が必須。
   * 欠落・期限切れ時は code: 0 のまま url が空で返ることがある（resolveDirectUrl で判定）。
   */
  async function getFile(params: LinkexGetFileParams): Promise<LinkexFile> {
    const response = await request<LinkexFileResponse>(
      "/api/drive/v1/file/get",
      {
        file_id: params.fileId,
        share_token: params.shareToken,
      },
      { signed: true },
    );

    const data = (response as { data?: unknown }).data;
    const file = isRecord(data) ? (data as { file?: unknown }).file : undefined;

    if (!isRecord(file)) {
      throw new LinkexApiError(
        "Linkexの動画情報を取得できませんでした。動画が削除された可能性があります。",
      );
    }

    return file as unknown as LinkexFile;
  }

  /**
   * 独自 JWT をリフレッシュトークンで更新する（POST /api/auth/v1/token/refresh）。
   *
   * - Authorization ヘッダは付けない（skipAuth）
   * - ボディは `{"refresh_token":"..."}` で、その文字列の MD5 を含めて署名する
   * - レスポンスの data.access_token が無ければ失敗。data.refresh_token が空・省略なら
   *   渡された refreshToken をそのまま引き継ぐ
   * - エラーメッセージにトークン・署名キーの値は含めない
   */
  async function refreshToken(
    refreshTokenValue: string,
  ): Promise<LinkexTokenRefreshResult> {
    const currentRefreshToken =
      typeof refreshTokenValue === "string" ? refreshTokenValue.trim() : "";
    if (!currentRefreshToken) {
      throw new LinkexApiError(
        "Linkexのトークンを更新できませんでした。設定画面から再ログインしてください。",
      );
    }

    const path = LINKEX_REFRESH_PATH;
    const body = JSON.stringify({ refresh_token: currentRefreshToken });

    // Authorization は絶対に付けない（auth 引数なし）。
    // 署名キー未設定ならここで LinkexSignKeyMissingError（fetch はしない）。
    const headers = buildLinkexRequestHeaders(
      {
        method: "POST",
        path,
        body,
        extra: {
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json",
        },
        signed: true,
        signKey: config.signKey,
      },
      undefined,
    );

    let response: Response;

    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: "POST",
        headers,
        body,
      });
    } catch {
      throw new LinkexApiError(
        "Linkexのトークンを更新できませんでした。ネットワーク接続を確認してください。",
      );
    }

    if (!response.ok) {
      throw new LinkexApiError(
        `Linkexのトークンを更新できませんでした（HTTP ${response.status}）。`,
        { code: response.status },
      );
    }

    let json: unknown;

    try {
      json = await response.json();
    } catch {
      throw new LinkexApiError(LINKEX_INVALID_RESPONSE_MESSAGE);
    }

    if (!isRecord(json) || typeof json.code !== "number") {
      throw new LinkexApiError(LINKEX_INVALID_RESPONSE_MESSAGE);
    }

    if (json.code !== 0) {
      throw new LinkexApiError(
        `Linkexのトークンを更新できませんでした（code ${json.code}）。`,
        { code: json.code },
      );
    }

    const data = (json as { data?: unknown }).data;
    const accessToken =
      isRecord(data) && typeof data.access_token === "string"
        ? data.access_token.trim()
        : "";

    if (!accessToken) {
      throw new LinkexApiError(
        "Linkexのトークンを更新できませんでした。設定画面から再ログインしてください。",
        { code: json.code },
      );
    }

    const nextRefreshToken =
      isRecord(data) && typeof data.refresh_token === "string"
        ? data.refresh_token.trim()
        : "";

    return {
      accessToken,
      refreshToken: nextRefreshToken || currentRefreshToken,
    };
  }

  /**
   * 再生・ダウンロード直前に /file/get を叩き、auth_key 付きの直リンクURLを取得する。
   * url が空のときは利用者向けエラー（LinkexEmptyUrlError）を投げる。
   */
  async function resolveDirectUrl(
    params: LinkexGetFileParams,
  ): Promise<LinkexDirectUrl> {
    const file = await getFile(params);
    const url = typeof file.url === "string" ? file.url.trim() : "";

    if (!url) {
      throw emptyDirectUrlError();
    }

    return { url, file };
  }

  return {
    getContent,
    getFile,
    refreshToken,
    resolveDirectUrl,
  };
}

export type LinkexClient = ReturnType<typeof createLinkexClient>;

/**
 * リフレッシュトークンで Linkex の独自 JWT を更新する単体関数。
 * signKey を省略した場合は環境変数 EXPO_PUBLIC_LINKEX_SIGN_KEY を使う。
 */
export async function refreshLinkexToken(
  refreshToken: string,
  options: LinkexRefreshTokenOptions = {},
): Promise<LinkexTokenRefreshResult> {
  return createLinkexClient(options).refreshToken(refreshToken);
}
