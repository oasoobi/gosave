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
   * 将来 Authorization / 署名が必要になったときの値。
   * 既定では付与しない（2026-12-26 時点は省略でも通過する）。
   */
  auth?: LinkexRequestAuth | (() => LinkexRequestAuth | undefined);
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

function toJapaneseApiError(
  code: number,
  serverMessage: string,
): LinkexApiError {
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

  /** ファイル詳細を取得する（code !== 0 は例外） */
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
      throw new LinkexApiError(
        "Linkexの動画URLを取得できませんでした。時間をおいてから再度お試しください。",
      );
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
