import type { EcloudResource } from "./types";

/**
 * Ecloud / Flow の land-page レスポンスを正規化する純粋関数。
 *
 * 元実装（Glamo/DriveCollections.swift の LandingResource.collection()）と同じく、
 * netDiskInfo の中にファイル情報がある形（info_by_links）と、
 * ファイル情報がトップレベルに並ぶ形（list_by_links_page の要素）の両方を受け付ける。
 * 数値・真偽値が文字列で来る場合も寛容に扱う。
 */

const VIDEO_EXTENSIONS = new Set([
  "mp4",
  "mov",
  "m4v",
  "webm",
  "mkv",
  "m3u8",
  "ts",
  "avi",
  "flv",
  "wmv",
  "mpg",
  "mpeg",
  "3gp",
]);

const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "heic",
  "heif",
  "bmp",
  "tif",
  "tiff",
  "avif",
  "svg",
]);

/** 画像でも動画でもないと分かっている拡張子（書類・音声など） */
const OTHER_EXTENSIONS = new Set([
  "pdf",
  "txt",
  "zip",
  "rar",
  "7z",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "mp3",
  "m4a",
  "wav",
  "flac",
  "aac",
  "ogg",
  "json",
  "html",
]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 文字列または数値をテキストにそろえる（空・不正なら ""） */
export function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function boolOf(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const lowered = value.trim().toLowerCase();
    if (lowered === "true") return true;
    if (lowered === "false") return false;
  }
  return undefined;
}

function nonNegativeIntOf(value: unknown): number | undefined {
  const text = textOf(value);
  if (!text) return undefined;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount < 0) return undefined;
  return Math.trunc(amount);
}

/** http/https の絶対URLだけを受け付ける（Glamo WebAddress.media 相当） */
export function httpUrlOf(value: unknown): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return undefined;
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (!url.hostname) return undefined;
    return text;
  } catch {
    return undefined;
  }
}

function extensionOfName(name: string): string {
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0 || dot === trimmed.length - 1) return "";
  return trimmed.slice(dot + 1).toLowerCase();
}

function extensionOfUrl(url: string | undefined): string {
  if (!url) return "";
  try {
    const pathname = new URL(url).pathname;
    const last = pathname.split("/").pop() ?? "";
    return extensionOfName(last);
  } catch {
    return "";
  }
}

function firstHttpUrl(...values: unknown[]): string | undefined {
  for (const value of values) {
    const url = httpUrlOf(value);
    if (url) return url;
  }
  return undefined;
}

function inferMediaKind(
  mime: string,
  name: string,
  fileUrl: string | undefined,
  m3u8Url: string | undefined,
  previewUrl: string | undefined,
): "video" | "image" | undefined {
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/") || mime.includes("mpegurl")) return "video";
  if (mime && mime !== "application/octet-stream") return undefined;

  // HLS のマニフェストがあれば動画（Glamo の `if stream != nil { return .video }`）
  if (m3u8Url) return "video";

  // 拡張子から推定。書類などと分かる拡張子は最初に出会った時点で対象外
  const extensions = [
    extensionOfName(name),
    extensionOfUrl(fileUrl),
    extensionOfUrl(previewUrl),
  ];

  for (const extension of extensions) {
    if (!extension) continue;
    if (IMAGE_EXTENSIONS.has(extension)) return "image";
    if (VIDEO_EXTENSIONS.has(extension)) return "video";
    if (OTHER_EXTENSIONS.has(extension)) return undefined;
  }

  return undefined;
}

export interface ParseEcloudResourceOptions {
  /** info_by_links に渡した共有コード（Glamo の requestedID 相当） */
  requestedId?: string;
}

/**
 * Glamo の DriveCollection.linkID 相当。landingPage が共有URL形式でも
 * 末尾のパスセグメントを共有コードとして取り出す。
 */
export function normalizeEcloudLink(raw: string): string {
  let value = raw.trim();
  if (!value) return "";

  const markdown = value.match(/\]\(([^)]+)\)/);
  if (markdown) value = markdown[1].trim();

  const pickLastSegment = (path: string): string | undefined => {
    const segments = path.split("/").filter((segment) => segment.length > 0);
    if (segments.length === 0) return undefined;
    const last = segments[segments.length - 1];
    try {
      return decodeURIComponent(last).trim();
    } catch {
      return last.trim();
    }
  };

  try {
    const url = new URL(value);
    return pickLastSegment(url.pathname) ?? value;
  } catch {
    // 相対パスやただの共有コード
    return pickLastSegment(value.split(/[?#]/)[0]) ?? value;
  }
}

/**
 * info_by_links の data（1件）や list_by_links_page の list 要素を
 * EcloudResource に正規化する。フォルダ判定（isFolder が真偽値）が無い場合は null。
 */
export function parseEcloudResource(
  raw: unknown,
  options: ParseEcloudResourceOptions = {},
): EcloudResource | null {
  if (!isRecord(raw)) return null;

  // 一部の Flow API は data: { info: { netDiskInfo... } } の形で包むことがあるため、
  // トップレベルに情報が無いときだけ info を開く。
  const unwrapped =
    !isRecord(raw.netDiskInfo) &&
    typeof raw.isFolder !== "boolean" &&
    isRecord(raw.info)
      ? raw.info
      : raw;

  const disk = isRecord(unwrapped.netDiskInfo) ? unwrapped.netDiskInfo : unwrapped;
  const extra = isRecord(unwrapped.extraInfo) ? unwrapped.extraInfo : {};

  const isFolder = boolOf(disk.isFolder);
  if (isFolder === undefined) return null;

  const requestedId = options.requestedId?.trim() || undefined;
  const landingPage = normalizeEcloudLink(textOf(disk.landingPage));
  const rawId = textOf(disk.id);
  const wrapped = unwrapped.netDiskInfo !== undefined || isFolder;

  const id = requestedId ?? (wrapped && landingPage ? landingPage : rawId);
  if (!id) return null;

  // Glamo の externalLinks 相当（sourceLink = landingPage ?? requestedID）
  const linkId = landingPage || requestedId || undefined;

  const resourceName = textOf(disk.name);
  const channelName = textOf(extra.channelName) || undefined;
  const sharedName = textOf(unwrapped.folderName) || channelName || "";
  const name =
    (isFolder && resourceName === "ROOT"
      ? sharedName || resourceName
      : resourceName || sharedName) || "video";

  const coverUrl = firstHttpUrl(
    disk.coverImage,
    unwrapped.shortCover,
    disk.shortCover,
    unwrapped.cover,
  );
  const m3u8Url = httpUrlOf(disk.m3u8Url);
  const fileUrl = httpUrlOf(disk.fileUrl);
  const originUrl = httpUrlOf(disk.originUrl);
  const previewUrl = httpUrlOf(disk.previewUrl);

  const mime = textOf(disk.mimeType).toLowerCase().split(";")[0].trim();
  const mediaKind = inferMediaKind(mime, name, fileUrl ?? originUrl, m3u8Url, previewUrl);

  const byteSize = nonNegativeIntOf(disk.fileSize);

  const resource: EcloudResource = {
    id,
    linkId,
    title: name,
    isFolder,
    coverUrl,
    mediaKind,
    m3u8Url,
    fileUrl,
    originUrl,
    previewUrl,
    byteSize,
    channelName,
  };

  return resource;
}

export interface ParsedEcloudLandingPage {
  list: EcloudResource[];
  total?: number;
}

/** list_by_links_page の data を正規化する。list 配列が無ければ null */
export function parseEcloudLandingPage(
  data: unknown,
): ParsedEcloudLandingPage | null {
  if (!isRecord(data)) return null;

  const container =
    !Array.isArray(data.list) && isRecord(data.info) && Array.isArray(data.info.list)
      ? data.info
      : data;

  if (!Array.isArray(container.list)) return null;

  const list: EcloudResource[] = [];
  for (const entry of container.list) {
    const resource = parseEcloudResource(entry);
    if (resource) list.push(resource);
  }

  const total = nonNegativeIntOf(container.total);
  return total === undefined ? { list } : { list, total };
}
