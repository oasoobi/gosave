/**
 * 動画ファイル名・URLから拡張子を扱う純粋関数。
 * Linkex の直リンクは拡張子のないURL（/pool/pub/.../<id>?uid=...）なので、
 * ファイル名（例: "076452879183.mov"）側の拡張子を保つために使う。
 */

export type KnownVideoExtension =
  | "mp4"
  | "mov"
  | "m4v"
  | "webm"
  | "mkv"
  | "m3u8";

export const KNOWN_VIDEO_EXTENSIONS: readonly KnownVideoExtension[] = [
  "mp4",
  "mov",
  "m4v",
  "webm",
  "mkv",
  "m3u8",
];

function splitLastExtension(name: string): {
  stem: string;
  extension: string;
} {
  const dot = name.lastIndexOf(".");

  if (dot <= 0 || dot === name.length - 1) {
    return { stem: name, extension: "" };
  }

  return {
    stem: name.slice(0, dot),
    extension: name.slice(dot + 1).toLowerCase(),
  };
}

function toKnownExtension(value: string): KnownVideoExtension | undefined {
  return (KNOWN_VIDEO_EXTENSIONS as readonly string[]).includes(value)
    ? (value as KnownVideoExtension)
    : undefined;
}

/**
 * ファイル名やタイトル（例: "Test / 076452879183.mov"）の末尾から動画拡張子を取り出す。
 * クエリや ".php" のような配信スクリプト拡張子は対象外。
 */
export function getVideoExtensionFromName(
  name: string | undefined | null,
): KnownVideoExtension | undefined {
  const trimmed = name?.trim();
  if (!trimmed) return undefined;

  const { extension } = splitLastExtension(trimmed);
  return toKnownExtension(extension);
}

/**
 * 直リンクURLのパス末尾から動画拡張子を取り出す。クエリ・フラグメントは見ない。
 * Linkex の直リンクのように拡張子のないパスなら undefined。
 */
export function getVideoExtensionFromUrl(
  url: string | undefined | null,
): KnownVideoExtension | undefined {
  const trimmed = url?.trim();
  if (!trimmed) return undefined;

  let pathname: string;

  try {
    pathname = new URL(trimmed).pathname;
  } catch {
    pathname = trimmed.split(/[?#]/)[0];
  }

  if (pathname.endsWith("/")) return undefined;

  const lastSegment = pathname.split("/").pop() ?? "";
  const { extension } = splitLastExtension(lastSegment);
  return toKnownExtension(extension);
}

/**
 * ファイル名の末尾に付いた動画拡張子を落とす（拡張子が無ければそのまま）。
 * 保存ファイル名に拡張子が二重に付くのを防ぐ。
 */
export function stripVideoExtensionFromName(name: string): string {
  const { stem, extension } = splitLastExtension(name);

  if (toKnownExtension(extension)) {
    return stem;
  }

  return name;
}

/** 保存ファイル名に使えない文字（パス区切りを含む）を "_" に置き換える */
export function sanitizeMediaFilename(name: string): string {
  return (
    name
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100) || "video"
  );
}

/**
 * ダウンロード保存用のファイル名を作る。
 * 例: "Test / 076452879183.mov" + "mov" → "Test _ 076452879183_<timestamp>.mov"
 * タイトルに `/` が含まれてもファイル名として壊れないようサニタイズし、
 * 末尾の拡張子が二重にならないよう落としてから拡張子を付ける。
 */
export function buildDownloadFilename(
  title: string | undefined,
  extension: string,
  now: number = Date.now(),
): string {
  const safe = sanitizeMediaFilename(title || "video");
  const base = stripVideoExtensionFromName(safe).trim() || "video";
  return `${base}_${now}.${extension}`;
}
