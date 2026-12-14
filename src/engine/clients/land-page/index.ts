import type {
  LandPageInfoResponse,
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

  return {
    getInfo,
    getFileList,
  };
}
