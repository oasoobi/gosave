import {
  isLinkexTokenExpired,
  type LinkexAuthStatus,
} from "../../../lib/linkex-auth-rules";
import {
  buildLinkexHeaders,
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
  LINKEX_BASE_URL,
  LINKEX_WEB_ORIGIN,
  type LinkexRequestAuth,
} from "./headers";

/** Linkex API がエラーを返したときの例外（メッセージは利用者向けの日本語） */
export class LinkexApiError extends Error {
  /** サーバーの code（通信自体に失敗したときは undefined） */
  readonly code?: number;
  /** サーバーが返した元の message（参考情報） */
  readonly serverMessage?: string;

  constructor(
    message: string,
    options: { code?: number; serverMessage?: string } = {},
  ) {
    super(message);
    this.name = "LinkexApiError";
    this.code = options.code;
    this.serverMessage = options.serverMessage;
  }
}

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const LINKEX_LOGIN_REQUIRED_MESSAGE =
  "Linkexのログインが必要です。設定画面の「Linkex にログイン」からログインしてください。";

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
  function emptyDirectUrlError(): LinkexApiError {
    const status = resolveAuthStatus();

    if (status === "missing") {
      return new LinkexApiError(
        "Linkexの動画URLを取得できませんでした。設定画面の「Linkex にログイン」からログインしてください。",
      );
    }

    if (status === "expired") {
      return new LinkexApiError(
        "Linkexのログイン期限が切れている可能性があります。設定画面から再ログインしてください。",
      );
    }

    return new LinkexApiError(
      "Linkexの動画URLを取得できませんでした。設定画面から再ログインするか、時間をおいて再度お試しください。",
    );
  }

  async function request<T>(
    path: string,
    params: Record<string, string | undefined>,
  ): Promise<T> {
    const url = new URL(`${baseUrl}${path}`);

    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, value);
      }
    }

    let response: Response;

    try {
      response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: buildLinkexHeaders(undefined, resolveAuth()),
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
      throw new LinkexApiError(
        "Linkexから正しい応答が返りませんでした。しばらくしてから再度お試しください。",
      );
    }

    if (!isRecord(json) || typeof json.code !== "number") {
      throw new LinkexApiError(
        "Linkexから正しい応答が返りませんでした。しばらくしてから再度お試しください。",
      );
    }

    if (json.code !== 0) {
      const serverMessage =
        typeof json.message === "string" ? json.message : "";
      throw toJapaneseApiError(json.code, serverMessage);
    }

    return json as unknown as T;
  }

  /** 共有ルート・フォルダの中身を1ページ取得する（code !== 0 は例外） */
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
      throw new LinkexApiError(
        "Linkexから正しい応答が返りませんでした。しばらくしてから再度お試しください。",
      );
    }

    return data as unknown as LinkexContentData;
  }

  /**
   * ファイル詳細を取得する（code !== 0 は例外）。
   * ログインしていないと code: 0 のまま url が空で返ることがある（resolveDirectUrl で判定）。
   */
  async function getFile(params: LinkexGetFileParams): Promise<LinkexFile> {
    const response = await request<LinkexFileResponse>(
      "/api/drive/v1/file/get",
      {
        file_id: params.fileId,
        share_token: params.shareToken,
      },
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
   * 再生・ダウンロード直前に /file/get を叩き、auth_key 付きの直リンクURLを取得する。
   * url が空のときは利用者向けエラーを投げる。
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
    resolveDirectUrl,
  };
}

export type LinkexClient = ReturnType<typeof createLinkexClient>;
