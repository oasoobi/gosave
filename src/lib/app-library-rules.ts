import { z } from "zod";

import { formatBytes } from "./download-size";
import type { PlayableScrapedItem } from "./swipe-navigation";

export const LIBRARY_DIR_NAME = "library";
export const LIBRARY_INDEX_FILE_NAME = "index.json";

/**
 * library/ 配下のファイル名として安全か（ディレクトリ移動や親参照を含まない）。
 * index.json は相対ファイル名だけを保存するので、読み書きの両方でこれを通す。
 */
export function isSafeLibraryFileName(name: string): boolean {
  return (
    name.length > 0 &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("\0")
  );
}

export const LibraryEntrySchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  fileName: z.string().refine(isSafeLibraryFileName, {
    message: "fileName must be a safe relative file name",
  }),
  mimeType: z.string().optional(),
  size: z.number().nonnegative().optional(),
  qualityLabel: z.string().optional(),
  pageUrl: z.string().optional(),
  sourceUrl: z.string().optional(),
  thumbnailUrl: z.string().optional(),
  createdAt: z.number(),
});

export type LibraryEntry = z.infer<typeof LibraryEntrySchema>;

export type ParsedLibraryIndex = {
  entries: LibraryEntry[];
  /** 壊れた JSON・不正なエントリ・重複 ID があり、index.json を書き直す必要があるか */
  needsRepair: boolean;
};

/**
 * index.json の生テキストを検証してエントリ一覧を返す。
 * 配列でない・壊れた JSON なら空、個々の壊れたエントリや重複 ID は読み飛ばす。
 */
export function parseLibraryIndexJson(
  text: string | null | undefined,
): ParsedLibraryIndex {
  if (typeof text !== "string" || text.trim().length === 0) {
    return { entries: [], needsRepair: false };
  }

  let raw: unknown;

  try {
    raw = JSON.parse(text);
  } catch {
    return { entries: [], needsRepair: true };
  }

  if (!Array.isArray(raw)) {
    return { entries: [], needsRepair: true };
  }

  const entries: LibraryEntry[] = [];
  const seenIds = new Set<string>();
  let dropped = 0;

  for (const item of raw) {
    const parsed = LibraryEntrySchema.safeParse(item);

    if (!parsed.success || seenIds.has(parsed.data.id)) {
      dropped += 1;
      continue;
    }

    seenIds.add(parsed.data.id);
    entries.push(parsed.data);
  }

  return { entries, needsRepair: dropped > 0 };
}

/** 実ファイルが存在するエントリだけに絞る（孤児エントリの除去）。 */
export function filterExistingLibraryEntries(
  entries: readonly LibraryEntry[],
  exists: (fileName: string) => boolean,
): LibraryEntry[] {
  return entries.filter((entry) => {
    try {
      return exists(entry.fileName);
    } catch {
      return false;
    }
  });
}

/** 新しい順（createdAt 降順、同時刻は id 順）に並べ替える。 */
export function sortLibraryEntriesNewestFirst(
  entries: readonly LibraryEntry[],
): LibraryEntry[] {
  return [...entries].sort((a, b) => {
    if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  });
}

/** `${timestamp}_${random}` 形式のエントリ ID を作る。 */
export function createLibraryEntryId(
  now: number,
  random: () => number = Math.random,
): string {
  const timestamp =
    typeof now === "number" && Number.isFinite(now) && now >= 0
      ? Math.floor(now)
      : Date.now();

  const randomPart = random()
    .toString(36)
    .slice(2, 8)
    .padEnd(6, "0");

  return `${timestamp}_${randomPart}`;
}

/** 元のファイル名からパス区切りや危険な文字を落とし、ファイル名だけにする。 */
export function sanitizeLibraryFileName(
  name: string | null | undefined,
): string {
  const base = (name ?? "").split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .trim();

  return cleaned.length > 0 ? cleaned : "video.mp4";
}

function limitFileNameLength(name: string, maxLength = 120): string {
  if (name.length <= maxLength) return name;

  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < name.length - 1;
  const extension = hasExtension ? name.slice(dot) : "";
  const stem = hasExtension ? name.slice(0, dot) : name;
  const maxStem = Math.max(1, maxLength - extension.length);

  return `${stem.slice(0, maxStem)}${extension}`;
}

/**
 * library/ に保存するファイル名を作る。ID を先頭に付けて重複を避け、
 * 拡張子は元のファイル名のものを残す。
 */
export function createLibraryFileName(
  id: string,
  originalName: string | null | undefined,
): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "_") || "entry";
  return limitFileNameLength(`${safeId}_${sanitizeLibraryFileName(originalName)}`);
}

/**
 * 既に同じ名前のファイルがある場合に `_2`, `_3`… と連番を付けて空き名を探す。
 * overwrite で上書きしないための名前決め。
 */
export function pickAvailableFileName(
  fileName: string,
  exists: (candidate: string) => boolean,
  maxAttempts = 100,
): string {
  if (!exists(fileName)) return fileName;

  const dot = fileName.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < fileName.length - 1;
  const stem = hasExtension ? fileName.slice(0, dot) : fileName;
  const extension = hasExtension ? fileName.slice(dot) : "";

  for (let attempt = 2; attempt <= maxAttempts; attempt += 1) {
    const candidate = `${stem}_${attempt}${extension}`;
    if (!exists(candidate)) return candidate;
  }

  // 空きが見つからない場合も上書きはせず、別名を返す。
  return `${stem}_${Date.now().toString(36)}${extension}`;
}

/** ライブラリのエントリを、既存の VideoPlayerModal で再生できる item に変換する。 */
export function libraryEntryToPlayableItem(
  entry: LibraryEntry,
  localUri: string,
): PlayableScrapedItem {
  return {
    id: entry.id,
    title: entry.title,
    pageUrl: entry.pageUrl ?? "",
    mediaUrl: localUri,
    image: entry.thumbnailUrl,
  };
}

export function summarizeLibrary(entries: readonly LibraryEntry[]): {
  count: number;
  totalBytes: number;
} {
  let totalBytes = 0;

  for (const entry of entries) {
    if (
      typeof entry.size === "number" &&
      Number.isFinite(entry.size) &&
      entry.size > 0
    ) {
      totalBytes += entry.size;
    }
  }

  return { count: entries.length, totalBytes };
}

/** 一覧ヘッダー用の件数・容量表示（例: "3件・1.2 GB"）。 */
export function formatLibrarySummary(entries: readonly LibraryEntry[]): string {
  const { count, totalBytes } = summarizeLibrary(entries);
  return `${count}件・${formatBytes(totalBytes) ?? "0 B"}`;
}

/**
 * URI が指定ディレクトリの配下（子）かどうか。
 * 一時ファイル削除の前に、本当にキャッシュ配下のファイルだけを消すための二重ガードに使う。
 */
export function isUriInsideDirectory(uri: string, dirUri: string): boolean {
  if (!uri || !dirUri) return false;

  const normalizedDir = dirUri.endsWith("/") ? dirUri : `${dirUri}/`;
  return uri.startsWith(normalizedDir) && uri.length > normalizedDir.length;
}
