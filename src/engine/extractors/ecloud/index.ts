import {
  DEFAULT_ECLOUD_PAGE_SIZE,
  EcloudNotFoundError,
} from "../../clients/ecloud";
import type { EcloudClient, EcloudResource } from "../../clients/ecloud";
import type { ScrapedItem } from "../../types";

/**
 * Ecloud 共有リンク（www.ecloud.website / ecloud.website / ecloud-douga.com）用の抽出処理。
 *
 * Glamo（funchan666/Glamo）の共有リンクの流れに合わせている:
 * - URL の末尾セグメント（または ?url= に包まれた共有URLの末尾）が共有コード
 * - info_by_links で共有リソース（単体ファイル or フォルダ）を取得
 * - フォルダなら list_by_links_page をページ送りしながら再帰的に展開し、
 *   ファイルが属するフォルダ名の並びを folderPath に入れる
 * - 動画の直リンクは抽出時に固定せず、再生・ダウンロード直前に
 *   info_by_links で都度解決する（mediaSource: { provider: "ecloud", linkId }）
 */

export const ECLOUD_SHARE_HOST = "ecloud.website";

/** Ecloud の共有ページとして扱うホスト。ミラーを追加するときはここに1行足す */
export const ECLOUD_SHARE_HOSTS = ["ecloud.website", "ecloud-douga.com"] as const;

export function isHostOrSubdomain(hostname: string, baseHostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const base = baseHostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  return host === base || host.endsWith(`.${base}`);
}

export function isEcloudHost(hostname: string): boolean {
  return ECLOUD_SHARE_HOSTS.some((base) => isHostOrSubdomain(hostname, base));
}

/** 共有コード（landingPage）に使える文字列。ドットを含むページ名は除外する */
const SHARE_CODE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function normalizeShareCode(raw: string): string | null {
  const value = decodeSegment(raw).trim();
  if (!value || !SHARE_CODE_PATTERN.test(value)) return null;
  return value;
}

function lastPathSegment(pathname: string): string {
  const segments = pathname.split("/").filter((segment) => segment.length > 0);
  return segments.length > 0 ? segments[segments.length - 1] : "";
}

/**
 * Ecloud の共有URLから共有コードを取り出す。該当しなければ null。
 *
 * - https://www.ecloud.website/<code> や https://www.ecloud.website/s/<code> の
 *   末尾セグメントを共有コードとして扱う（Glamo の DriveCollection.linkID 相当）
 * - 共有リダイレクト形式（?url=<共有URL>）は、Glamo の incomingLinkID と同じく
 *   6文字を超える末尾セグメントの先頭1文字を落としてから使う
 */
export interface ParseEcloudShareCodeOptions {
  /**
   * 標準の Ecloud ホスト以外を許可するときの対象ホスト。
   * フォールバックで利用者が Ecloud を選んだ未対応サイトにだけ使う。
   */
  hostname?: string;
}

export function parseEcloudShareCode(
  input: URL | string,
  options: ParseEcloudShareCodeOptions = {},
): string | null {
  let parsed: URL;

  try {
    parsed = typeof input === "string" ? new URL(input) : input;
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const hostAllowed = options.hostname
    ? isHostOrSubdomain(parsed.hostname, options.hostname)
    : isEcloudHost(parsed.hostname);
  if (!hostAllowed) return null;

  const nestedRaw = parsed.searchParams.get("url");
  if (nestedRaw) {
    try {
      const nested = new URL(nestedRaw);
      if (nested.protocol === "http:" || nested.protocol === "https:") {
        let segment = decodeSegment(lastPathSegment(nested.pathname)).trim();
        if (segment.length > 6) segment = segment.slice(1);
        const nestedCode = normalizeShareCode(segment);
        if (nestedCode) return nestedCode;
      }
    } catch {
      // ?url= が URL でなければ通常のパスから読む
    }
  }

  return normalizeShareCode(lastPathSegment(parsed.pathname));
}

export interface EcloudExtractOptions {
  /**
   * 標準の Ecloud ホスト以外を許可するときの対象ホスト。
   * フォールバックで利用者が Ecloud を選んだ未対応サイトにだけ使う。
   */
  hostname?: string;
  /** 1ページあたりの件数（既定 20） */
  pageSize?: number;
  /** 全フォルダを通じた API ページ取得数の上限（既定 50）。暴走防止 */
  maxPages?: number;
  /** 取得するサブフォルダ数の上限（既定 100）。暴走防止 */
  maxFolders?: number;
  /** サブフォルダの入れ子の深さ上限（既定 5）。ルート直下のフォルダは深さ1 */
  maxDepth?: number;
  /** 返す動画件数の上限（既定 1000）。暴走防止 */
  maxItems?: number;
}

export const DEFAULT_ECLOUD_MAX_PAGES = 50;
export const DEFAULT_ECLOUD_MAX_FOLDERS = 100;
export const DEFAULT_ECLOUD_MAX_DEPTH = 5;
export const DEFAULT_ECLOUD_MAX_ITEMS = 1000;

interface FolderQueueEntry {
  link: string;
  /** ルートからのフォルダ名の並び（表示用） */
  path: string[];
  /** ルート=0、ルート直下のフォルダ=1 */
  depth: number;
}

function toSafeInt(value: number | undefined, fallback: number, min: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const int = Math.trunc(value);
  return int >= min ? int : fallback;
}

function toScrapedItem(
  resource: EcloudResource,
  pageUrl: string,
  folderPath: string[],
): ScrapedItem | null {
  if (resource.isFolder) return null;
  if (resource.mediaKind !== "video") return null;

  const linkId = resource.linkId?.trim();
  const directUrl = resource.m3u8Url ?? resource.fileUrl ?? resource.originUrl;
  if (!linkId && !directUrl) return null;

  const item: ScrapedItem = {
    id: resource.id,
    title: resource.title,
    pageUrl,
    image: resource.coverUrl,
    folderPath: folderPath.length > 0 ? [...folderPath] : undefined,
  };

  // 直リンクが期限切れ・都度発行でも困らないよう、リンクIDがあれば遅延解決にする
  if (linkId) {
    item.mediaSource = { provider: "ecloud", linkId };
  } else if (directUrl) {
    item.mediaUrl = directUrl;
  }

  return item;
}

export async function extractEcloudShare(
  url: URL,
  client: EcloudClient,
  options: EcloudExtractOptions = {},
): Promise<ScrapedItem[]> {
  const shareCode = parseEcloudShareCode(
    url,
    options.hostname ? { hostname: options.hostname } : undefined,
  );

  if (!shareCode) {
    throw new Error("Invalid Ecloud share URL");
  }

  const pageSize = toSafeInt(options.pageSize, DEFAULT_ECLOUD_PAGE_SIZE, 1);
  const maxPages = toSafeInt(options.maxPages, DEFAULT_ECLOUD_MAX_PAGES, 1);
  const maxFolders = toSafeInt(options.maxFolders, DEFAULT_ECLOUD_MAX_FOLDERS, 0);
  const maxDepth = toSafeInt(options.maxDepth, DEFAULT_ECLOUD_MAX_DEPTH, 0);
  const maxItems = toSafeInt(options.maxItems, DEFAULT_ECLOUD_MAX_ITEMS, 1);

  const pageUrl = url.toString();

  const root = await client.getLandingInfo(shareCode);
  if (!root) throw new EcloudNotFoundError();

  // 単体ファイルの共有リンクは、その1件だけを返す（Glamo の IncomingSharedResourceView 相当）
  if (!root.isFolder) {
    const item = toScrapedItem(root, pageUrl, []);
    return item ? [item] : [];
  }

  const items: ScrapedItem[] = [];
  const seenItemIds = new Set<string>();
  const visitedFolderLinks = new Set<string>();

  const rootLink = root.linkId ?? shareCode;
  visitedFolderLinks.add(rootLink);

  const queue: FolderQueueEntry[] = [
    { link: rootLink, path: [], depth: 0 },
  ];
  let foldersQueued = 0;
  let pagesFetched = 0;

  while (queue.length > 0 && items.length < maxItems && pagesFetched < maxPages) {
    const folder = queue.shift()!;

    if (folder.depth > maxDepth) continue;

    let pageNo = 1;
    let effectiveSize = 0;

    while (pagesFetched < maxPages && items.length < maxItems) {
      let page;

      try {
        page = await client.getLandingPage(folder.link, { pageNo, pageSize });
      } catch (error) {
        if (pageNo === 1) throw error;
        // 2ページ目以降の失敗は、取れた分だけ返す
        break;
      }

      pagesFetched += 1;
      const list = page.list;

      if (list.length === 0) break;
      if (effectiveSize === 0) effectiveSize = list.length;

      let progressed = false;

      for (const resource of list) {
        if (items.length >= maxItems) break;

        if (resource.isFolder) {
          const childLink = resource.linkId ?? resource.id;
          if (!childLink || visitedFolderLinks.has(childLink)) continue;

          if (folder.depth < maxDepth && foldersQueued < maxFolders) {
            visitedFolderLinks.add(childLink);
            foldersQueued += 1;
            progressed = true;
            queue.push({
              link: childLink,
              path: [...folder.path, resource.title],
              depth: folder.depth + 1,
            });
          }
          continue;
        }

        if (seenItemIds.has(resource.id)) continue;

        const item = toScrapedItem(resource, pageUrl, folder.path);
        if (!item) continue;

        seenItemIds.add(resource.id);
        items.push(item);
        progressed = true;
      }

      // 同じページを返し続けるサーバーでも無限ループしない
      if (!progressed) break;

      const total = page.total;
      const hasMore =
        typeof total === "number" && total >= 0
          ? pageNo * effectiveSize < total
          : list.length >= effectiveSize;

      if (!hasMore) break;

      pageNo += 1;
    }
  }

  return items;
}
