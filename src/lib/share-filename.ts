const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "m4v", "webm", "mkv"]);
const DEFAULT_VIDEO_EXTENSION = "mp4";
const MAX_BASE_LENGTH = 60;

function getPathname(mediaUrl: string): string {
  try {
    return new URL(mediaUrl).pathname;
  } catch {
    return mediaUrl.split(/[?#]/)[0];
  }
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function splitExtension(name: string): { stem: string; extension: string } {
  const dot = name.lastIndexOf(".");

  if (dot <= 0 || dot === name.length - 1) {
    return { stem: name, extension: "" };
  }

  return {
    stem: name.slice(0, dot),
    extension: name.slice(dot + 1).toLowerCase(),
  };
}

/**
 * URLのパス末尾のファイル名を返す。クエリ文字列・フラグメントは見ない。
 * パスが "/" で終わるときはファイル名なしとして空文字を返す。
 */
function getUrlFileName(mediaUrl: string): string {
  const pathname = getPathname(mediaUrl);

  if (pathname.endsWith("/")) return "";

  return decodeSegment(pathname.split("/").pop() ?? "");
}

function sanitizeBaseName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .slice(0, MAX_BASE_LENGTH)
    .trim()
    .replace(/[. ]+$/g, "");
}

/** ファイル名の末尾が動画拡張子なら、その拡張子を小文字で返す（.php は先に落とす） */
function getVideoExtension(name: string): string | undefined {
  const { extension } = splitExtension(name.replace(/\.php$/i, "").trim());

  return VIDEO_EXTENSIONS.has(extension) ? extension : undefined;
}

/**
 * 共有ファイルの拡張子を決める。
 * URLのパス → タイトル → mp4 の順に見て、
 * ".php" のような配信スクリプトの拡張子や拡張子なしは mp4 にフォールバックする。
 */
export function getShareVideoExtension(
  mediaUrl: string,
  title?: string,
): string {
  return (
    getVideoExtension(getUrlFileName(mediaUrl)) ??
    (title ? getVideoExtension(title) : undefined) ??
    DEFAULT_VIDEO_EXTENSION
  );
}

/**
 * 共有用の動画ファイル名を作る。
 * - 拡張子は URL のパス（無ければタイトル）から決める
 * - ベース名はタイトルを優先し、無ければ URL のパス末尾のファイル名を使う
 * - ベース名にすでに動画拡張子や .php が付いていても二重に付けない
 */
export function getShareVideoFilename(
  mediaUrl: string,
  title?: string,
): string {
  const extension = getShareVideoExtension(mediaUrl, title);
  const base =
    toBaseName(title ?? "") ||
    toBaseName(getUrlFileName(mediaUrl)) ||
    "video";

  return `${base}.${extension}`;
}

/** ベース名から .php と動画拡張子を落とし、ファイル名に使える形にする */
function toBaseName(name: string): string {
  let base = name.replace(/\.php$/i, "").trim();
  const { stem, extension } = splitExtension(base);

  if (VIDEO_EXTENSIONS.has(extension)) {
    base = stem;
  }

  return sanitizeBaseName(base);
}
