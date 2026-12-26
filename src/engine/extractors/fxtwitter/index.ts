import type {
  FxTwitterClient,
  FxTwitterFormat,
  FxTwitterMedia,
  FxTwitterStatus,
} from "@/engine/clients/fxtwitter";
import {
  getVideoExtensionFromUrl,
  sanitizeMediaFilename,
} from "@/engine/media-filename";
import type { ScrapedItem } from "@/engine/types";

/**
 * X（Twitter）のポストURL対応（FxEmbed API v2 利用）。
 * 元ポストの動画・GIF だけを抽出し、引用ポストや画像は対象外。
 */

/** 対応する X 系ホスト名（www. / mobile. 付きも許可） */
export const X_STATUS_HOSTNAMES = [
  "x.com",
  "twitter.com",
  "fxtwitter.com",
  "fixupx.com",
  "vxtwitter.com",
] as const;

export const X_STATUS_URL_MESSAGE =
  "XのポストURL（/status/...）を指定してください。";

const MAX_TITLE_TEXT_LENGTH = 40;
const MAX_DESCRIPTION_LENGTH = 200;

/**
 * /<screen_name>/status/<id>、/i/status/<id>、/i/web/status/<id> に一致。
 * 末尾の /video/1 や /photo/1 などのサブパス、最後のスラッシュも許容する。
 */
const STATUS_PATH_PATTERN =
  /^\/(?:i\/web|[A-Za-z0-9_]+)\/status\/(\d+)(?:\/(?:video|photo)\/\d+|\/analytics)?\/?$/;

export function isSupportedXHostname(
  hostname: string | undefined | null,
): boolean {
  const host = (hostname ?? "").trim().toLowerCase().replace(/\.+$/, "");
  if (!host) return false;

  const base = host.replace(/^(?:www|mobile)\./, "");
  return (X_STATUS_HOSTNAMES as readonly string[]).includes(base);
}

export interface ParsedXStatusUrl {
  statusId: string;
}

/** 対応ホストのポストURLから数値の status ID を取り出す（該当しなければ null） */
export function parseXStatusUrl(url: URL | string): ParsedXStatusUrl | null {
  let parsed: URL;

  try {
    parsed = typeof url === "string" ? new URL(url) : url;
  } catch {
    return null;
  }

  if (!isSupportedXHostname(parsed.hostname)) return null;

  const match = parsed.pathname.match(STATUS_PATH_PATTERN);
  if (!match) return null;

  return { statusId: match[1] };
}

function trimString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function numeric(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function mediaArea(media: { width?: number; height?: number }): number {
  return numeric(media.width) * numeric(media.height);
}

/**
 * メディア1件から、再生に使う直リンク（https の mp4）を選ぶ。
 * formats 内の mp4 からビットレート最大 → 解像度（幅×高さ）→ サイズの順で選び、
 * mp4 が無ければ video.url を使う。
 */
export function pickBestVideoUrl(media: FxTwitterMedia): string | undefined {
  const formats = Array.isArray(media.formats) ? media.formats : [];

  const candidates = formats.filter(
    (format): format is FxTwitterFormat =>
      !!format &&
      typeof format.url === "string" &&
      /^https:\/\/\S+$/i.test(format.url.trim()) &&
      typeof format.container === "string" &&
      format.container.trim().toLowerCase() === "mp4",
  );

  if (candidates.length > 0) {
    const sorted = [...candidates].sort((a, b) => {
      const bitrateDiff = numeric(b.bitrate) - numeric(a.bitrate);
      if (bitrateDiff !== 0) return bitrateDiff;

      const areaDiff = mediaArea(b) - mediaArea(a);
      if (areaDiff !== 0) return areaDiff;

      return numeric(b.size) - numeric(a.size);
    });

    return sorted[0].url!.trim();
  }

  const directUrl = trimString(media.url);
  return /^https:\/\/\S+$/i.test(directUrl) ? directUrl : undefined;
}

function isVideoOrGifType(type: unknown): boolean {
  return type === "video" || type === "gif";
}

/**
 * 元ポストの動画・GIF だけを集める。
 * status.media.videos があればそれを使い、無ければ status.media.all から
 * type が video / gif のものだけを拾う。引用ポスト（status.quote）は見ない。
 */
function collectVideos(status: FxTwitterStatus): FxTwitterMedia[] {
  const media = status.media;
  if (!media || typeof media !== "object") return [];

  if (Array.isArray(media.videos) && media.videos.length > 0) {
    return media.videos.filter(
      (entry): entry is FxTwitterMedia =>
        !!entry &&
        typeof entry === "object" &&
        (entry.type === undefined || isVideoOrGifType(entry.type)),
    );
  }

  if (Array.isArray(media.all)) {
    return media.all.filter(
      (entry): entry is FxTwitterMedia =>
        !!entry && typeof entry === "object" && isVideoOrGifType(entry.type),
    );
  }

  return [];
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncateCodePoints(
  value: string,
  max: number,
  ellipsis: string,
): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  return `${chars.slice(0, max).join("").trim()}${ellipsis}`;
}

function buildItemTitle(options: {
  screenName: string;
  text: string;
  statusId: string;
  index: number;
  total: number;
  extension: string;
}): string {
  const { screenName, text, statusId, index, total, extension } = options;
  const author = collapseWhitespace(screenName);
  const snippet = truncateCodePoints(
    collapseWhitespace(text),
    MAX_TITLE_TEXT_LENGTH,
    "…",
  );
  const parts = [author ? `@${author}` : "", snippet].filter(Boolean);

  let base = parts.join(" ") || `X post ${statusId}`;
  if (total > 1) base = `${base} (${index + 1})`;

  // `/` や改行、保存できない文字を除いてファイル名として安全にする
  const safe = sanitizeMediaFilename(base);
  return `${safe}.${extension}`;
}

function toPublishedAt(status: FxTwitterStatus): string | undefined {
  const createdAt = trimString(status.created_at);
  if (createdAt) return createdAt;

  if (
    typeof status.created_timestamp === "number" &&
    Number.isFinite(status.created_timestamp)
  ) {
    return new Date(status.created_timestamp * 1000).toISOString();
  }

  return undefined;
}

function buildCanonicalPageUrl(
  status: FxTwitterStatus,
  statusId: string,
  screenName: string,
): string {
  const rawUrl = trimString(status.url);
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;

  return screenName
    ? `https://x.com/${screenName}/status/${statusId}`
    : `https://x.com/i/status/${statusId}`;
}

/** FxEmbed API の status オブジェクトを ScrapedItem 配列に変換する */
export function buildXItemsFromStatus(
  status: FxTwitterStatus,
  fallbackStatusId: string,
): ScrapedItem[] {
  const apiId = trimString(status.id);
  const statusId = /^\d+$/.test(apiId) ? apiId : fallbackStatusId;
  const screenName = trimString(status.author?.screen_name).replace(/^@+/, "");
  const text = typeof status.text === "string" ? status.text : "";
  const pageUrl = buildCanonicalPageUrl(status, statusId, screenName);
  const publishedAt = toPublishedAt(status);
  const normalizedText = collapseWhitespace(text);
  const description = normalizedText
    ? truncateCodePoints(normalizedText, MAX_DESCRIPTION_LENGTH, "…")
    : undefined;

  const videos = collectVideos(status);

  const playable: {
    video: FxTwitterMedia;
    mediaUrl: string;
    sourceIndex: number;
  }[] = [];

  videos.forEach((video, index) => {
    const mediaUrl = pickBestVideoUrl(video);
    if (mediaUrl) playable.push({ video, mediaUrl, sourceIndex: index });
  });

  const usedIds = new Set<string>();
  const total = playable.length;
  const items: ScrapedItem[] = [];

  playable.forEach(({ video, mediaUrl, sourceIndex }, index) => {
    const extension = getVideoExtensionFromUrl(mediaUrl) ?? "mp4";
    const rawId = trimString(video.id);
    let id = rawId || `${statusId}-${sourceIndex}`;

    if (usedIds.has(id)) id = `${statusId}-${sourceIndex}`;
    if (usedIds.has(id)) id = `${statusId}-${index}-${usedIds.size}`;
    usedIds.add(id);

    const thumbnail = trimString(video.thumbnail_url);

    const item: ScrapedItem = {
      id,
      title: buildItemTitle({
        screenName,
        text,
        statusId,
        index,
        total,
        extension,
      }),
      pageUrl,
      mediaUrl,
    };

    if (thumbnail) item.image = thumbnail;
    if (publishedAt) item.publishedAt = publishedAt;
    if (description) item.description = description;

    items.push(item);
  });

  return items;
}

/**
 * X のポストURLから FxEmbed API v2 でポスト情報を取り、動画・GIF を
 * ScrapedItem に変換する。ポストURLでなければ日本語エラー、動画が無いポストは []。
 */
export async function extractFxTwitterStatus(
  url: URL,
  client: FxTwitterClient,
): Promise<ScrapedItem[]> {
  if (!isSupportedXHostname(url.hostname)) {
    throw new Error(X_STATUS_URL_MESSAGE);
  }

  const parsed = parseXStatusUrl(url);
  if (!parsed) {
    throw new Error(X_STATUS_URL_MESSAGE);
  }

  const status = await client.getStatus(parsed.statusId);
  return buildXItemsFromStatus(status, parsed.statusId);
}
