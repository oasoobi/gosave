import { Directory, File, Paths } from "expo-file-system";
import * as MediaLibrary from "expo-media-library/legacy";

import type { ScrapedItem } from "@/engine/types";

import {
  LIBRARY_DIR_NAME,
  LIBRARY_INDEX_FILE_NAME,
  createLibraryEntryId,
  createLibraryFileName,
  filterExistingLibraryEntries,
  isSafeLibraryFileName,
  parseLibraryIndexJson,
  pickAvailableFileName,
  sortLibraryEntriesNewestFirst,
  type LibraryEntry,
} from "./app-library-rules";

export type { LibraryEntry } from "./app-library-rules";

const libraryDir = new Directory(Paths.document, LIBRARY_DIR_NAME);
const indexFile = new File(libraryDir, LIBRARY_INDEX_FILE_NAME);

export type SaveToAppLibraryMeta = {
  mimeType?: string;
  qualityLabel?: string;
};

function ensureLibraryDir(): void {
  if (!libraryDir.exists) {
    libraryDir.create({ intermediates: true, idempotent: true });
  }
}

function fileExistsInLibrary(fileName: string): boolean {
  if (!isSafeLibraryFileName(fileName)) return false;

  try {
    return new File(libraryDir, fileName).exists;
  } catch {
    return false;
  }
}

async function writeIndexEntries(entries: LibraryEntry[]): Promise<void> {
  ensureLibraryDir();

  if (!indexFile.exists) {
    indexFile.create({ intermediates: true });
  }

  await indexFile.write(JSON.stringify(entries));
}

async function readIndexEntries(): Promise<{
  entries: LibraryEntry[];
  needsRepair: boolean;
}> {
  try {
    if (!indexFile.exists) return { entries: [], needsRepair: false };

    return parseLibraryIndexJson(await indexFile.text());
  } catch (error) {
    console.warn("[Library] index の読み込みに失敗:", error);
    return { entries: [], needsRepair: false };
  }
}

// index.json の読み書きは直列化する。並列ダウンロードの完了が同時でも
// read-modify-write がぶつかってエントリが消えないようにする。
let indexQueue: Promise<void> = Promise.resolve();

function enqueueIndexTask<T>(task: () => Promise<T>): Promise<T> {
  const result = indexQueue.then(task, task);

  indexQueue = result.then(
    () => undefined,
    () => undefined,
  );

  return result;
}

/**
 * library/ に保存済みの動画一覧を新しい順で返す。
 * index.json に記録があるが実ファイルが無い孤児エントリや壊れたエントリは除外し、
 * 必要なら index.json を掃除して書き直す。
 */
export function loadLibraryEntries(): Promise<LibraryEntry[]> {
  return enqueueIndexTask(async () => {
    const { entries, needsRepair } = await readIndexEntries();

    const existing = filterExistingLibraryEntries(entries, fileExistsInLibrary);
    const sorted = sortLibraryEntriesNewestFirst(existing);

    if (needsRepair || existing.length !== entries.length) {
      try {
        await writeIndexEntries(sorted);
      } catch (error) {
        console.warn("[Library] index の掃除に失敗:", error);
      }
    }

    return sorted;
  });
}

/**
 * ダウンロード済みの一時ファイルをアプリ内ライブラリ（Paths.document/library/）へ移し、
 * index.json に追記する。
 *
 * - move 成功後は outputFile.uri が移動先（library 配下）を指すようになる。
 *   呼び出し側は一時ファイルを消す前に、この関数が成功したかを必ず確認すること。
 * - index の追記は直列化され、並列保存でもエントリが消えない。
 * - index に記録できなかった場合は、孤児を残さないよう移動先ファイルを削除して例外を投げる。
 */
export function saveToAppLibrary(
  outputFile: File,
  item: ScrapedItem,
  meta: SaveToAppLibraryMeta = {},
): Promise<LibraryEntry> {
  return enqueueIndexTask(async () => {
    ensureLibraryDir();

    const now = Date.now();
    const id = createLibraryEntryId(now);
    const baseName = createLibraryFileName(id, outputFile.name);
    const fileName = pickAvailableFileName(baseName, fileExistsInLibrary);
    const dest = new File(libraryDir, fileName);

    // move に失敗した場合は一時ファイルが cache 側に残るので、呼び出し側の finally が掃除する。
    await outputFile.move(dest, { overwrite: false });

    try {
      const size = dest.size;
      const entry: LibraryEntry = {
        id,
        title: item.title?.trim() || "video",
        fileName: dest.name,
        mimeType: meta.mimeType || dest.type || undefined,
        size: Number.isFinite(size) && size > 0 ? size : undefined,
        qualityLabel: meta.qualityLabel || undefined,
        pageUrl: item.pageUrl || undefined,
        sourceUrl: item.mediaUrl || undefined,
        thumbnailUrl: item.image || undefined,
        createdAt: Date.now(),
      };

      const { entries: current } = await readIndexEntries();
      const existing = filterExistingLibraryEntries(current, fileExistsInLibrary);
      await writeIndexEntries(
        sortLibraryEntriesNewestFirst([entry, ...existing]),
      );

      return entry;
    } catch (error) {
      // index に記録できなかったファイルは孤児として残さない。
      try {
        if (dest.exists) dest.delete();
      } catch (cleanupError) {
        console.warn("[Library] 移動済みファイルの後始末に失敗:", cleanupError);
      }

      throw error;
    }
  });
}

/**
 * ライブラリのエントリを削除する（実ファイルと index.json の両方）。
 * 実ファイルの削除に失敗した場合は例外を投げ、index からも消さない。
 */
export function removeLibraryEntry(id: string): Promise<void> {
  return enqueueIndexTask(async () => {
    const { entries } = await readIndexEntries();
    const target = entries.find((entry) => entry.id === id);

    if (target && isSafeLibraryFileName(target.fileName)) {
      const file = new File(libraryDir, target.fileName);
      if (file.exists) {
        file.delete();
      }
    }

    const remaining = filterExistingLibraryEntries(
      entries.filter((entry) => entry.id !== id),
      fileExistsInLibrary,
    );

    await writeIndexEntries(sortLibraryEntriesNewestFirst(remaining));
  });
}

export function getLibraryEntryFile(
  entry: Pick<LibraryEntry, "fileName">,
): File | null {
  if (!isSafeLibraryFileName(entry.fileName)) return null;

  try {
    return new File(libraryDir, entry.fileName);
  } catch {
    return null;
  }
}

/** エントリのローカルファイル URI を返す（ファイルが無ければ null）。 */
export function resolveLibraryEntryUri(
  entry: Pick<LibraryEntry, "fileName">,
): string | null {
  const file = getLibraryEntryFile(entry);
  if (!file || !file.exists) return null;

  return file.uri;
}

/**
 * ライブラリの動画を写真アプリにコピー保存する。
 * ライブラリ側のファイルは残す（移動しない）。
 */
export async function saveLibraryEntryToPhotos(
  entry: LibraryEntry,
): Promise<void> {
  const file = getLibraryEntryFile(entry);

  if (!file || !file.exists) {
    throw new Error("動画ファイルが見つかりません。");
  }

  const permission = await MediaLibrary.requestPermissionsAsync(true, [
    "video",
  ]);

  if (!permission.granted) {
    throw new Error(
      "写真アプリへの保存が許可されていません。設定アプリで写真への追加を許可してください。",
    );
  }

  await MediaLibrary.createAssetAsync(file.uri);
}
