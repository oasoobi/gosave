import type {
  ScrapeDocument,
  ScrapedItem,
} from "@/engine/types";
import type {
  GoFileItem,
  GoFileMetadata,
  GoFileResponse,
} from "@/engine/adapters/gofile-io/api";

const VIDEO_EXTENSIONS = /\.(mov|mp4|m4v|webm|mkv)$/i;

type GoFilePage = GoFileResponse & { metadata?: GoFileMetadata };

export const DEFAULT_GOFILE_MAX_DEPTH = 5;
export const DEFAULT_GOFILE_MAX_FOLDERS = 100;
export const DEFAULT_GOFILE_MAX_PAGES = 100;
export const DEFAULT_GOFILE_MAX_ITEMS = 1000;

/**
 * 取得済みの /contents/<contentId> レスポンス1件分。
 * WebView の注入スクリプトは、ルートとサブフォルダの全ページをこの形で送ってくる。
 */
export interface GoFileFolderPage {
  /** リクエストURLの /contents/<contentId>（共有コードまたはUUID）。読み取れなければ空 */
  contentId: string;
  /** metadata.page（不明なら 1） */
  page: number;
  /** HTTPステータス（0 は通信エラー） */
  status: number;
  /** 2xx のときの JSON。解析できなければ null */
  json: GoFilePage | null;
}

export interface GoFileExtractOptions {
  /** サブフォルダの入れ子の深さ上限（既定 5）。ルート直下のフォルダは深さ1 */
  maxDepth?: number;
  /** 取得するサブフォルダ数の上限（既定 100） */
  maxFolders?: number;
  /** 全フォルダを通じたページ数の上限（既定 100） */
  maxPages?: number;
  /** 返す動画件数の上限（既定 1000） */
  maxItems?: number;
  /** ルートの /d/<code> のコード。未指定なら最初の有効なページのフォルダをルートとみなす */
  rootCode?: string;
  /** 共有ページURL（ファイルの pageUrl が作れないときのフォールバック） */
  pageUrl?: string;
  /** ファイル再生・ダウンロード時に送るヘッダー */
  mediaHeaders?: Record<string, string>;
}

function isVideoSrc(src: string | undefined): boolean {
  if (!src) return false;
  // ?token=... や #... が付いていても拡張子で判定する
  const path = src.split(/[?#]/)[0];
  return VIDEO_EXTENSIONS.test(path);
}

function toSafeInt(value: number | undefined, fallback: number, min: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const int = Math.trunc(value);
  return int >= min ? int : fallback;
}

/** レスポンスURL https://api.gofile.io/contents/<contentId>?... から contentId を取り出す */
export function parseGoFileContentId(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (url.hostname !== "api.gofile.io") return null;

  const match = /^\/contents\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) return null;

  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/** 共有ページURL https://gofile.io/d/<code> から共有コードを取り出す */
export function parseGoFileRootCode(pageUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return null;
  }

  if (url.hostname !== "gofile.io" && url.hostname !== "www.gofile.io") return null;

  const match = /^\/d\/([^/]+)\/?$/.exec(url.pathname);
  if (!match) return null;

  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function rootStatusMessage(status: string | undefined): string {
  switch (status) {
    case "error-passwordRequired":
      return "GoFile: このフォルダはパスワードで保護されています";
    case "error-notFound":
      return "GoFile: フォルダが見つかりませんでした";
    default:
      return `GoFile API error: ${status}`;
  }
}

function rootGateMessage(data: GoFileResponse["data"]): string {
  if (data.password === true) {
    return "GoFile: このフォルダはパスワードで保護されています";
  }
  if (data.expire) {
    return "GoFile: この共有リンクは期限切れです";
  }
  if (data.public === false) {
    return "GoFile: このフォルダは非公開です";
  }
  return "GoFile: このフォルダにはアクセスできません";
}

/**
 * 取得済みページの一覧から、ルート→サブフォルダを幅優先で辿って動画だけを ScrapedItem にする。
 *
 * - ルート直下のファイルは folderPath なし、サブフォルダ内は ["親", "子"] の形で入れる
 * - フォルダ自体は項目にしない
 * - 同じフォルダは visitedFolders で一度しか処理しない（循環・重複防止）
 * - パスワード保護・アクセス不可のサブフォルダはルートの一覧を壊さずスキップする
 * - ルートがアクセス不可なら理由が分かるエラーを投げる
 * - サブフォルダの取得失敗・ページ取りこぼしは黙って欠けさせずエラーにする
 */
export function buildGoFileItemsFromPages(
  pages: GoFileFolderPage[],
  options: GoFileExtractOptions = {},
): ScrapedItem[] {
  const maxDepth = toSafeInt(options.maxDepth, DEFAULT_GOFILE_MAX_DEPTH, 0);
  const maxFolders = toSafeInt(options.maxFolders, DEFAULT_GOFILE_MAX_FOLDERS, 0);
  const maxPages = toSafeInt(options.maxPages, DEFAULT_GOFILE_MAX_PAGES, 1);
  const maxItems = toSafeInt(options.maxItems, DEFAULT_GOFILE_MAX_ITEMS, 1);
  const fallbackPageUrl = options.pageUrl || "https://gofile.io";
  const mediaHeaders = options.mediaHeaders;

  // contentId ごとにページをまとめる
  const groups = new Map<string, GoFileFolderPage[]>();
  for (const page of pages) {
    if (!page.contentId) continue;
    const list = groups.get(page.contentId) ?? [];
    list.push(page);
    groups.set(page.contentId, list);
  }

  // UUID や共有コードから、レスポンスの取得キー（contentId）を引けるようにする
  const alias = new Map<string, string>();
  for (const [key, list] of groups) {
    alias.set(key, key);
    for (const page of list) {
      const data = page.json?.data;
      if (!data) continue;
      if (typeof data.id === "string" && data.id) alias.set(data.id, key);
      if (typeof data.code === "string" && data.code) alias.set(data.code, key);
    }
  }

  let rootKey: string | undefined;
  if (options.rootCode) {
    const resolved = alias.get(options.rootCode) ?? options.rootCode;
    if (groups.has(resolved)) rootKey = resolved;
  }
  if (!rootKey) {
    // 先頭の有効なレスポンス（ページ自身が最初に取得したルート）のフォルダをルートとみなす
    for (const page of pages) {
      if (page.status < 200 || page.status >= 300 || !page.json) continue;
      const resolved = alias.get(page.contentId) ?? page.contentId;
      if (groups.has(resolved)) {
        rootKey = resolved;
        break;
      }
    }
  }

  if (!rootKey || !groups.has(rootKey)) {
    throw new Error("GoFile contents response not captured");
  }

  const items: ScrapedItem[] = [];
  const seenFileIds = new Set<string>();
  const visitedFolders = new Set<string>();
  const queue: { id: string; path: string[]; depth: number }[] = [];
  let pagesFetched = 0;
  let foldersQueued = 0;

  visitedFolders.add(rootKey);
  queue.push({ id: rootKey, path: [], depth: 0 });

  const folderLabel = (path: string[]) =>
    path.length > 0 ? `フォルダ「${path.join(" / ")}」` : "フォルダ";

  while (queue.length > 0) {
    if (pagesFetched >= maxPages || items.length >= maxItems) break;

    const folder = queue.shift()!;
    const isRoot = folder.depth === 0;
    const groupKey = alias.get(folder.id) ?? folder.id;
    const groupPages = groups.get(groupKey);

    if (!groupPages || groupPages.length === 0) {
      if (isRoot) throw new Error("GoFile contents response not captured");
      throw new Error(
        `GoFile: ${folderLabel(folder.path)}の内容を取得できませんでした`,
      );
    }

    const okPages = groupPages
      .filter((p) => p.status >= 200 && p.status < 300 && p.json !== null)
      .sort((a, b) => a.page - b.page);
    const failed = groupPages.find((p) => p.status < 200 || p.status >= 300);

    if (isRoot) {
      // ルートは、1ページでも取れていれば従来どおりページ取りこぼしのチェックに進む
      if (okPages.length === 0) {
        if (failed) {
          throw new Error(
            failed.status > 0
              ? `GoFile API error: ${failed.status}`
              : "GoFile API error: 0",
          );
        }
        throw new Error("GoFile contents response not captured");
      }
    } else {
      // サブフォルダのHTTP失敗・通信エラーは黙って捨てない
      if (failed) {
        const detail =
          failed.status > 0 ? ` (HTTP ${failed.status})` : "（通信エラー）";
        throw new Error(
          `GoFile: ${folderLabel(folder.path)}の取得に失敗しました${detail}`,
        );
      }
      if (okPages.length === 0) {
        throw new Error(
          `GoFile: ${folderLabel(folder.path)}の内容を取得できませんでした`,
        );
      }
    }

    const first = okPages[0];
    if (!first?.json) {
      if (isRoot) throw new Error("GoFile contents response not captured");
      throw new Error(
        `GoFile: ${folderLabel(folder.path)}の内容を取得できませんでした`,
      );
    }

    if (first.json.status !== "ok") {
      if (isRoot) throw new Error(rootStatusMessage(first.json.status));
      // パスワード保護・アクセス不可のサブフォルダはスキップ
      continue;
    }

    if (!first.json.data || first.json.data.canAccess === false) {
      if (isRoot) {
        if (first.json.data) throw new Error(rootGateMessage(first.json.data));
        throw new Error("GoFile: このフォルダにはアクセスできません");
      }
      // アクセス不可のサブフォルダはスキップ
      continue;
    }

    // 取りこぼしチェック: 最後のページが hasNextPage: false になっているか
    const lastMeta = okPages
      .map((p) => p.json?.metadata)
      .filter((m): m is GoFileMetadata => !!m)
      .sort((a, b) => a.page - b.page)
      .at(-1);

    if (lastMeta?.hasNextPage) {
      throw new Error(
        isRoot
          ? `GoFile: ${lastMeta.page}/${lastMeta.totalPages} ページまでしか取得できていません`
          : `GoFile: ${folderLabel(folder.path)}は ${lastMeta.page}/${lastMeta.totalPages} ページまでしか取得できていません`,
      );
    }

    for (const page of okPages) {
      if (pagesFetched >= maxPages || items.length >= maxItems) break;
      pagesFetched += 1;

      const json = page.json;
      if (!json || json.status !== "ok") continue;
      const children: Record<string, GoFileItem> = json.data?.children ?? {};

      for (const child of Object.values(children)) {
        if (items.length >= maxItems) break;

        if (child.type === "folder") {
          const folderId = child.id || child.code;
          if (!folderId) continue;

          const resolvedKey = alias.get(folderId) ?? folderId;
          if (visitedFolders.has(resolvedKey)) continue;
          visitedFolders.add(resolvedKey);

          if (folder.depth < maxDepth && foldersQueued < maxFolders) {
            foldersQueued += 1;
            const name =
              typeof child.name === "string" && child.name.trim().length > 0
                ? child.name.trim()
                : "フォルダ";
            queue.push({
              id: folderId,
              path: [...folder.path, name],
              depth: folder.depth + 1,
            });
          }
          continue;
        }

        if (child.type !== "file") continue;
        if (!isVideoSrc(child.link)) continue;
        if (seenFileIds.has(child.id)) continue;

        seenFileIds.add(child.id);
        items.push({
          id: child.id,
          title: child.name,
          pageUrl:
            typeof child.code === "string" && child.code
              ? `https://gofile.io/d/${child.code}`
              : fallbackPageUrl,
          mediaUrl: child.link,
          mediaHeaders,
          image: child.thumbnail,
          folderPath: folder.path.length > 0 ? [...folder.path] : undefined,
        });
      }
    }
  }

  return items;
}

export async function extractGoFile(
  document: ScrapeDocument,
  options: GoFileExtractOptions = {},
): Promise<ScrapedItem[]> {
  const captured = document.responses ?? [];

  const okResponses = captured.filter(
    (r) => r.status >= 200 && r.status < 300,
  );

  if (okResponses.length === 0) {
    const status = captured[0]?.status;
    throw new Error(
      status
        ? `GoFile API error: ${status}`
        : "GoFile contents response not captured",
    );
  }

  const pages: GoFileFolderPage[] = captured.map((r) => {
    let json: GoFilePage | null = null;

    if (r.status >= 200 && r.status < 300) {
      try {
        json = JSON.parse(r.body) as GoFilePage;
      } catch {
        json = null;
      }
    }

    const pageNumber =
      json?.metadata && typeof json.metadata.page === "number"
        ? json.metadata.page
        : 1;

    return {
      contentId: parseGoFileContentId(r.url) ?? "",
      page: pageNumber,
      status: r.status,
      json,
    };
  });

  const token = document.cookies?.accountToken;
  const mediaHeaders =
    options.mediaHeaders ??
    (token ? { Cookie: `accountToken=${token}` } : undefined);

  return buildGoFileItemsFromPages(pages, {
    ...options,
    rootCode: options.rootCode ?? parseGoFileRootCode(document.url) ?? undefined,
    pageUrl: options.pageUrl ?? document.url,
    mediaHeaders,
  });
}
