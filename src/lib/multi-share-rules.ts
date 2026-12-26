import type { MediaSource, ScrapedItem } from "../engine/types";
import { isUriInsideDirectory } from "./app-library-rules";
import { isUsableMediaSource } from "./media-source-rules";
import {
  MULTI_SHARE_TEMP_DIR_PREFIX,
  isMultiShareTempDirName,
} from "./cache-rules";
import { getShareVideoFilename } from "./share-filename";

// ----------------------------------------
// 一時ディレクトリ・ファイル名（純粋関数）
// ----------------------------------------

/**
 * 一括共有の1セッション分の一時ディレクトリ名を作る（例: `multi-share-1735000000000-ab12cd`）。
 * Paths.cache 直下に作り、共有後にこのディレクトリごと削除する。
 */
export function createMultiShareSessionDirName(
  now: number = Date.now(),
  random: () => number = Math.random,
): string {
  const timestamp =
    typeof now === "number" && Number.isFinite(now) && now >= 0
      ? Math.floor(now)
      : Date.now();

  const rawRandom = (() => {
    try {
      return random().toString(36).slice(2).toLowerCase();
    } catch {
      return "";
    }
  })();

  const alnum = rawRandom.replace(/[^a-z0-9]/g, "");
  const randomPart = (alnum.length > 0 ? alnum : "0")
    .slice(0, 6)
    .padEnd(6, "0");

  return `${MULTI_SHARE_TEMP_DIR_PREFIX}${timestamp}-${randomPart}`;
}

/** 共有用の一時ファイル名に使えない文字やパス区切りを落とす。空になったら `video.mp4`。 */
export function sanitizeShareFilename(filename: string): string {
  const base = (filename ?? "").split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .trim();

  return cleaned.length > 0 ? cleaned : "video.mp4";
}

/**
 * 一括共有で保存する一時ファイル名を作る。
 * 選択順の連番（01-, 02-, ...）を先頭に付けるため、同じタイトルの動画が複数あっても
 * 大文字小文字を区別しないファイルシステム上でもファイル名が衝突しない。
 */
export function buildShareTempFilename(index: number, filename: string): string {
  const safeIndex =
    typeof index === "number" && Number.isFinite(index) && index >= 0
      ? Math.floor(index)
      : 0;
  const prefix = String(safeIndex + 1).padStart(2, "0");
  return `${prefix}-${sanitizeShareFilename(filename)}`;
}

/** 複数件のファイル名に連番を付けて、衝突しない一時ファイル名の配列を作る。 */
export function buildShareTempFilenames(filenames: readonly string[]): string[] {
  return filenames.map((name, index) => buildShareTempFilename(index, name));
}

/**
 * ダウンロードが必要なリモート項目に、共有用の一時ファイル名を割り当てる。
 * 元の動画タイトル・URL から `getShareVideoFilename` で拡張子付きの名前を作ってから連番を付ける。
 */
export function assignRemoteShareFilenames(
  remoteItems: readonly { title?: string; mediaUrl: string }[],
): string[] {
  return remoteItems.map((item, index) =>
    buildShareTempFilename(
      index,
      getShareVideoFilename(item.mediaUrl, item.title),
    ),
  );
}

// ----------------------------------------
// 後始末（クリーンアップ）の対象選別（純粋関数）
// ----------------------------------------

/**
 * 共有後に削除してよい一時ファイル URI だけを選ぶ。
 * 「このセッションの一時ディレクトリ配下」かつ「Paths.cache 配下」の二重ガードで、
 * ライブラリなどの元ファイルやキャッシュ直下の別ファイルは絶対に対象にしない。
 */
export function selectShareCleanupUris(
  createdUris: readonly string[],
  sessionDirUri: string,
  cacheDirUri: string,
): string[] {
  if (!sessionDirUri || !cacheDirUri) return [];

  return createdUris.filter(
    (uri) =>
      typeof uri === "string" &&
      isUriInsideDirectory(uri, cacheDirUri) &&
      isUriInsideDirectory(uri, sessionDirUri),
  );
}

/**
 * セッションの一時ディレクトリ自体を削除してよいか。
 * Paths.cache 配下の `multi-share-*` ディレクトリだけを許可する。
 */
export function isDeletableShareSessionDir(
  sessionDirUri: string,
  cacheDirUri: string,
): boolean {
  if (!sessionDirUri || !cacheDirUri) return false;
  if (!isUriInsideDirectory(sessionDirUri, cacheDirUri)) return false;

  const name = sessionDirUri.split("/").filter(Boolean).pop() ?? "";
  return isMultiShareTempDirName(name);
}

// ----------------------------------------
// ホームの一括共有ターゲット
// ----------------------------------------

export type HomeShareTarget =
  | { kind: "local"; title: string; uri: string }
  | {
      kind: "remote";
      title: string;
      /** 直リンクURL。Linkex など遅延解決の項目は空で mediaSource だけを持つ */
      mediaUrl?: string;
      mediaSource?: MediaSource;
      headers?: Record<string, string>;
    };

/**
 * planHomeShare の結果（ScrapedItem と local/remote の別）から、
 * 一括共有の実行に渡すターゲット配列を作る。並び順は一覧のまま保つ。
 */
export function createHomeShareTargets(
  jobs: readonly { item: ScrapedItem; kind: "local" | "remote" }[],
): HomeShareTarget[] {
  const targets: HomeShareTarget[] = [];

  for (const { item, kind } of jobs) {
    const title = item.title || "動画";
    const mediaUrl = item.mediaUrl?.trim();

    if (kind === "local") {
      if (mediaUrl) targets.push({ kind: "local", title, uri: mediaUrl });
      continue;
    }

    if (isUsableMediaSource(item.mediaSource)) {
      // 遅延解決の項目は参照情報だけを持たせ、共有直前に直リンクを解決する
      targets.push({
        kind: "remote",
        title,
        mediaSource: item.mediaSource,
        headers: item.mediaHeaders,
      });
      continue;
    }

    if (mediaUrl) {
      targets.push({
        kind: "remote",
        title,
        mediaUrl,
        headers: item.mediaHeaders,
      });
    }
  }

  return targets;
}

// ----------------------------------------
// 進捗表示・結果メッセージ
// ----------------------------------------

/**
 * 一括共有の進捗状態。
 * - downloading: ネイティブ共有シート用に一時ディレクトリへダウンロード中
 * - opening: 全件ダウンロード完了後に共有シートを開いている
 * - sequentialSharing: フォールバックの1件ずつ共有中
 */
export type MultiShareProgressState =
  | { phase: "downloading"; current: number; total: number; title: string }
  | { phase: "opening" }
  | { phase: "sequentialSharing"; current: number; total: number; title: string };

function clampProgress(current: number, total: number): {
  current: number;
  total: number;
} {
  const safeTotal =
    typeof total === "number" && Number.isFinite(total) && total > 0
      ? Math.floor(total)
      : 0;
  const safeCurrent =
    typeof current === "number" && Number.isFinite(current)
      ? Math.min(Math.max(Math.floor(current), 0), safeTotal)
      : 0;
  return { current: safeCurrent, total: safeTotal };
}

/** 進捗ピル1行目（主タイトル）。 */
export function getMultiShareProgressTitle(
  progress: MultiShareProgressState,
): string {
  if (progress.phase === "opening") return "共有シートを開いています…";
  return progress.title || "動画";
}

/** 進捗ピル2行目（詳細）。opening のときは空文字（2行目を出さない）。 */
export function formatMultiShareProgressDetail(
  progress: MultiShareProgressState,
): string {
  if (progress.phase === "opening") return "";

  const { current, total } = clampProgress(progress.current, progress.total);
  if (progress.phase === "downloading") {
    return `ダウンロード中 ${current}/${total}`;
  }
  return `共有 ${current}/${total}`;
}

/** 共有シートに渡せるファイルが1件以上あるか。0件なら共有シートは開かない。 */
export function shouldOpenMultiShareSheet(readyCount: number): boolean {
  return (
    typeof readyCount === "number" &&
    Number.isFinite(readyCount) &&
    readyCount > 0
  );
}

export type MultiShareOutcomeSummary = {
  /** 共有シートに渡した件数（0 のときは共有シートを開いていない） */
  shared: number;
  /** ダウンロード失敗などで共有できなかった件数 */
  failed: number;
  /** ダウンロード中に利用者が中止した */
  cancelled: boolean;
  skippedHls: number;
  skippedNoUrl: number;
};

/**
 * 一括共有（1回の共有シート）の結果を1つのメッセージにまとめる。
 * すべて問題なく共有できたときは null（通知不要）。
 */
export function summarizeMultiShareOutcome(
  outcome: MultiShareOutcomeSummary,
): string | null {
  const shared = normalizeCount(outcome.shared);
  const failed = normalizeCount(outcome.failed);
  const skippedHls = normalizeCount(outcome.skippedHls);
  const skippedNoUrl = normalizeCount(outcome.skippedNoUrl);

  if (
    shared === 0 &&
    failed === 0 &&
    !outcome.cancelled &&
    skippedHls === 0 &&
    skippedNoUrl === 0
  ) {
    return "共有できる動画がありませんでした。";
  }

  const hasIssues =
    failed > 0 ||
    outcome.cancelled ||
    skippedHls > 0 ||
    skippedNoUrl > 0;

  if (!hasIssues && shared > 0) return null;

  const lines: string[] = [];

  if (shared > 0) lines.push(`${shared}件を共有しました。`);
  if (outcome.cancelled) lines.push("共有を途中で中止しました。");
  if (failed > 0) lines.push(`${failed}件は共有できませんでした。`);
  if (skippedHls > 0) {
    lines.push(
      `HLS形式の${skippedHls}件は直接共有できないためスキップしました。`,
    );
  }
  if (skippedNoUrl > 0) {
    lines.push(`動画URLがない${skippedNoUrl}件はスキップしました。`);
  }

  return lines.length > 0 ? lines.join("\n") : null;
}

function normalizeCount(value: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}
