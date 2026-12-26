import type { ScrapedItem } from "../../types";
import type {
  LinkexClient,
  LinkexContentItem,
} from "../../clients/linkex";

/**
 * Linkex 共有URL（https://linkex.io/d/<share_token>・/f/<share_token>・/s/<share_token>、
 * または www.linkex.io）のパスから share_token を取り出す。
 * 末尾スラッシュ・クエリ・ハッシュは許容する。
 * 招待ページの /i/<token> は共有ではないため対象外。
 */
export const LINKEX_SHARE_PATH_PATTERN = /^\/[dfs]\/([^/?#]+)\/?$/;

export function parseLinkexShareToken(url: URL | string): string | null {
  let parsed: URL;

  try {
    parsed = typeof url === "string" ? new URL(url) : url;
  } catch {
    return null;
  }

  if (parsed.hostname !== "linkex.io" && parsed.hostname !== "www.linkex.io") {
    return null;
  }

  const match = parsed.pathname.match(LINKEX_SHARE_PATH_PATTERN);
  if (!match) return null;

  let token = match[1];
  try {
    token = decodeURIComponent(token);
  } catch {
    // decode できない生の値をそのまま使う
  }

  token = token.trim();
  return token.length > 0 ? token : null;
}

export interface LinkexExtractOptions {
  /** 1ページあたりの件数（既定 20） */
  pageSize?: number;
  /** 全フォルダを通じた API ページ取得数の上限（既定 100）。暴走防止 */
  maxPages?: number;
  /** 取得するサブフォルダ数の上限（既定 100）。暴走防止 */
  maxFolders?: number;
  /** サブフォルダの入れ子の深さ上限（既定 5）。ルート直下のフォルダは深さ1 */
  maxDepth?: number;
  /** 返す動画件数の上限（既定 1000）。暴走防止 */
  maxItems?: number;
}

export const DEFAULT_LINKEX_PAGE_SIZE = 20;
export const DEFAULT_LINKEX_MAX_PAGES = 100;
export const DEFAULT_LINKEX_MAX_FOLDERS = 100;
export const DEFAULT_LINKEX_MAX_DEPTH = 5;
export const DEFAULT_LINKEX_MAX_ITEMS = 1000;

interface FolderQueueEntry {
  /** null は共有のルート */
  id: string | null;
  /** ルートからのフォルダ名の並び（表示用） */
  path: string[];
  /** ルート=0、ルート直下のフォルダ=1 */
  depth: number;
}

interface RawContentItem {
  id?: unknown;
  type?: unknown;
  name?: unknown;
  cover?: unknown;
}

function toSafeInt(value: number | undefined, fallback: number, min: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const int = Math.trunc(value);
  return int >= min ? int : fallback;
}

/**
 * Linkex 共有フォルダの中身を再帰的にフラット展開し、動画を ScrapedItem に変換する。
 *
 * - サブフォルダは parent_id を使って再帰取得し、ファイルが属するフォルダの並びを folderPath に入れる
 *   （ルート直下のファイルは folderPath なし、サブフォルダ内は ["親", "子"]。title はファイル名のまま）
 * - 同じフォルダIDは visitedFolderIds で一度しか処理しない（循環・重複防止）
 * - maxPages / maxFolders / maxDepth / maxItems の安全上限で暴走を止める
 * - 抽出時は /file/get を呼ばない（直リンクは再生・ダウンロード直前に遅延解決する）
 *   mediaUrl は入れず、mediaSource（shareToken + fileId）だけを持たせる
 * - type === "video" だけを対象にし、画像などそれ以外のタイプは安全にスキップする
 */
export async function extractLinkexShare(
  url: URL,
  client: LinkexClient,
  options: LinkexExtractOptions = {},
): Promise<ScrapedItem[]> {
  const shareToken = parseLinkexShareToken(url);

  if (!shareToken) {
    throw new Error("Invalid Linkex share URL");
  }

  const pageSize = toSafeInt(
    options.pageSize,
    DEFAULT_LINKEX_PAGE_SIZE,
    1,
  );
  const maxPages = toSafeInt(options.maxPages, DEFAULT_LINKEX_MAX_PAGES, 1);
  const maxFolders = toSafeInt(options.maxFolders, DEFAULT_LINKEX_MAX_FOLDERS, 0);
  const maxDepth = toSafeInt(options.maxDepth, DEFAULT_LINKEX_MAX_DEPTH, 0);
  const maxItems = toSafeInt(options.maxItems, DEFAULT_LINKEX_MAX_ITEMS, 1);

  const pageUrl = url.toString();
  const items: ScrapedItem[] = [];
  const visitedFolderIds = new Set<string>();
  const seenFileIds = new Set<string>();

  const queue: FolderQueueEntry[] = [{ id: null, path: [], depth: 0 }];
  let foldersQueued = 0;
  let pagesFetched = 0;

  while (queue.length > 0 && items.length < maxItems && pagesFetched < maxPages) {
    const folder = queue.shift()!;

    if (folder.depth > maxDepth) continue;

    let page = 1;

    while (pagesFetched < maxPages && items.length < maxItems) {
      const data = await client.getContent({
        shareToken,
        parentId: folder.id ?? undefined,
        page,
        pageSize,
        needParents: false,
      });

      pagesFetched += 1;

      const list = Array.isArray(data.list) ? data.list : [];

      for (const raw of list as RawContentItem[]) {
        if (items.length >= maxItems) break;

        const id = typeof raw.id === "string" ? raw.id.trim() : "";
        const type = typeof raw.type === "string" ? raw.type : "";
        const name =
          typeof raw.name === "string" ? raw.name.trim() : "";

        if (!id) continue;

        if (type === "folder") {
          // 循環・重複防止: 一度キューに入れたフォルダは二度と処理しない
          if (visitedFolderIds.has(id)) continue;
          visitedFolderIds.add(id);

          if (folder.depth < maxDepth && foldersQueued < maxFolders) {
            foldersQueued += 1;
            queue.push({
              id,
              path: [...folder.path, name || "フォルダ"],
              depth: folder.depth + 1,
            });
          }
          continue;
        }

        if (type !== "video") {
          // 画像など動画以外のタイプは壊さず安全にスキップする
          continue;
        }

        if (seenFileIds.has(id)) continue;
        seenFileIds.add(id);

        const title = name || "video";
        const cover =
          typeof raw.cover === "string" && raw.cover.trim().length > 0
            ? raw.cover.trim()
            : undefined;

        items.push({
          id,
          title,
          pageUrl,
          image: cover,
          folderPath: folder.path.length > 0 ? [...folder.path] : undefined,
          mediaSource: {
            provider: "linkex",
            shareToken,
            fileId: id,
          },
        });
      }

      const hasNext = data.pagination?.has_next === true;

      if (!hasNext) break;

      // サーバーが同じページを返し続けるような異常時も maxPages で必ず止まる
      page += 1;
    }
  }

  return items;
}
