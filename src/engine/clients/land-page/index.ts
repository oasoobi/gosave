import type {
  LandPageInfoResponse,
  LandPageListItem,
  LandPageListResponse,
} from "./types";

export type {
  LandPageInfoResponse,
  LandPageListItem,
  LandPageListResponse,
  LandPageNetDiskInfo,
} from "./types";

export interface LandPageClientConfig {
  apiBase: string;
  domain: string;
}

export interface GetFileListOptions {
  pageNo?: number;
  pageSize?: number;
  sortOrder?: number;
}

export interface GetAllFilesOptions {
  /** 1ページあたりの件数（既定 20）。サーバー側で上限があっても自動で追従する */
  pageSize?: number;
  /** 取得するページ数の上限（既定 50）。暴走防止 */
  maxPages?: number;
  /** 2ページ目以降の同時リクエスト数（既定 3） */
  concurrency?: number;
  sortOrder?: number;
}

export function createLandPageClient(
  config: LandPageClientConfig
) {
  const apiBase = config.apiBase.replace(/\/+$/, "");

  async function request<T>(
    endpoint: string,
    params: Record<string, string>
  ): Promise<T> {
    const url = new URL(
      `${apiBase}/app-api/flow/land-page/${endpoint}`
    );

    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }

    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(
        `Land Page API HTTP error: ${response.status}`
      );
    }

    const json: unknown = await response.json();

    if (
      typeof json !== "object" ||
      json === null ||
      !("code" in json) ||
      typeof json.code !== "number"
    ) {
      throw new Error("Invalid Land Page API response");
    }

    if (json.code !== 0) {
      const message =
        "msg" in json && typeof json.msg === "string"
          ? json.msg
          : "Unknown API error";

      throw new Error(`Land Page API error: ${message}`);
    }

    return json as T;
  }

  function getInfo(
    externalLinks: string
  ): Promise<LandPageInfoResponse> {
    return request("getInfo", {
      externalLinks,
      domain: config.domain,
      forceRedirect: "",
    });
  }

  function getFileList(
    externalLinks: string,
    options: GetFileListOptions = {}
  ): Promise<LandPageListResponse> {
    return request("list_by_links_page", {
      externalLinks,
      domain: config.domain,
      pageNo: String(options.pageNo ?? 1),
      pageSize: String(options.pageSize ?? 20),
      sortOrder: String(options.sortOrder ?? 2),
    });
  }

  /**
   * フォルダ内の全ページを取得して連結する。
   * - 1ページ目で total と実際の1ページ件数を取り、残りのページ数を決める
   * - 2ページ目以降は同時 concurrency 件で取得（順序は保つ）
   * - 2ページ目以降の失敗は、取れた分だけ返す（1ページ目の失敗は例外）
   * - id で重複を除く（pageNo を無視するサーバーでも無限に増えない）
   */
  async function getAllFiles(
    externalLinks: string,
    options: GetAllFilesOptions = {}
  ): Promise<LandPageListItem[]> {
    const pageSize = options.pageSize ?? 20;
    const maxPages = options.maxPages ?? 50;
    const concurrency = Math.max(1, options.concurrency ?? 3);
    const sortOrder = options.sortOrder;

    const first = await getFileList(externalLinks, {
      pageNo: 1,
      pageSize,
      sortOrder,
    });

    const total = first.data.total;
    const effectiveSize = first.data.list.length;
    const pages: LandPageListItem[][] = [first.data.list];

    if (effectiveSize > 0 && total > effectiveSize) {
      const lastPage = Math.min(
        Math.ceil(total / effectiveSize),
        maxPages
      );
      const pageNos: number[] = [];
      for (let n = 2; n <= lastPage; n++) pageNos.push(n);

      let cursor = 0;
      const worker = async () => {
        while (cursor < pageNos.length) {
          const pageNo = pageNos[cursor++];
          try {
            const res = await getFileList(externalLinks, {
              pageNo,
              pageSize,
              sortOrder,
            });
            pages[pageNo - 1] = res.data.list;
          } catch (error) {
            console.warn(
              `[LandPage] page ${pageNo} failed:`,
              error
            );
            pages[pageNo - 1] = [];
          }
        }
      };

      await Promise.all(
        Array.from(
          { length: Math.min(concurrency, pageNos.length) },
          worker
        )
      );
    }

    const seen = new Set<string>();
    const all: LandPageListItem[] = [];

    for (const item of pages.flat()) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      all.push(item);
    }

    return all;
  }

  return {
    getInfo,
    getFileList,
    getAllFiles,
  };
}
