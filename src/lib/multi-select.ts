import type { MediaSource, ScrapedItem } from "../engine/types";
import { getMediaIdentity, isUsableMediaSource } from "./media-source-rules";

/**
 * 一覧の表示方法（リスト / タイル）。
 * ホームの結果一覧とライブラリで共通に使う。
 */
export type ViewMode = "list" | "grid";

export function isViewMode(value: unknown): value is ViewMode {
  return value === "list" || value === "grid";
}

// ----------------------------------------
// 選択集合の操作（純粋関数）
// ----------------------------------------

/** 選択状態をトグルした新しい Set を返す（元の Set は変更しない）。 */
export function toggleSelectedId(
  selected: ReadonlySet<string>,
  id: string,
): Set<string> {
  const next = new Set(selected);

  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }

  return next;
}

/** 渡された ID をすべて選択した Set を返す。 */
export function selectAllIds(ids: readonly string[]): Set<string> {
  return new Set(ids);
}

export function clearSelectedIds(): Set<string> {
  return new Set();
}

/**
 * 一覧から消えた ID を取り除いた Set を返す。
 * 中身が変わらないときは同じ Set を返すので、state 更新の無駄打ちを避けられる。
 */
export function pruneSelectedIds(
  selected: ReadonlySet<string>,
  validIds: readonly string[],
): Set<string> {
  const valid = new Set(validIds);
  let changed = false;

  for (const id of selected) {
    if (!valid.has(id)) {
      changed = true;
      break;
    }
  }

  if (!changed) return selected as Set<string>;

  const next = new Set<string>();
  for (const id of validIds) {
    if (selected.has(id)) next.add(id);
  }
  return next;
}

/** validIds が空なら false。すべて選択されていれば true。 */
export function areAllSelected(
  selected: ReadonlySet<string>,
  ids: readonly string[],
): boolean {
  if (ids.length === 0) return false;
  return ids.every((id) => selected.has(id));
}

/** 一覧の並び順のまま、選択されている ID だけを返す。 */
export function getSelectedIds(
  ids: readonly string[],
  selected: ReadonlySet<string>,
): string[] {
  return ids.filter((id) => selected.has(id));
}

/** 複数選択モードの中央に出す件数表示（例: "2項目"）。 */
export function formatSelectedCount(count: number): string {
  const safe =
    typeof count === "number" && Number.isFinite(count) && count > 0
      ? Math.floor(count)
      : 0;
  return `${safe}項目`;
}

/** 左上の全選択ピルのラベル。全件選択中は「解除」。 */
export function getSelectAllLabel(allSelected: boolean): string {
  return allSelected ? "すべてを選択解除" : "すべて選択";
}

/** 共有の進捗表示（例: "共有 2/3"）。 */
export function formatShareProgress(current: number, total: number): string {
  const safeTotal =
    typeof total === "number" && Number.isFinite(total) && total > 0
      ? Math.floor(total)
      : 0;
  const safeCurrent =
    typeof current === "number" && Number.isFinite(current)
      ? Math.min(Math.max(Math.floor(current), 0), safeTotal)
      : 0;
  return `共有 ${safeCurrent}/${safeTotal}`;
}

// ----------------------------------------
// 共有・ダウンロード対象の判定
// ----------------------------------------

/** mediaUrl のパス末尾が HLS（.m3u8）か。クエリ文字列・フラグメントは見ない。 */
export function isHlsMediaUrl(mediaUrl: string | undefined | null): boolean {
  const url = mediaUrl?.trim();
  if (!url) return false;
  const path = url.split("#")[0].split("?")[0];
  return /\.m3u8$/i.test(path);
}

export type ShareSourceKind = "local" | "remote" | "hls" | "none";

/**
 * 共有する動画の種類を判定する。
 * - local: 端末内の file:// （ライブラリの動画など。コピーも削除もせず直接共有できる）
 * - remote: 一時ダウンロードしてから共有する通常の動画 URL
 * - hls: .m3u8（直接のファイル共有に対応しないためスキップ）
 * - none: mediaUrl なし
 */
export function classifyShareSource(
  mediaUrl: string | undefined | null,
): ShareSourceKind {
  const url = mediaUrl?.trim();
  if (!url) return "none";
  if (/^file:\/\//i.test(url)) return "local";
  if (isHlsMediaUrl(url)) return "hls";
  return "remote";
}

export type HomeSharePlan = {
  jobs: { item: ScrapedItem; kind: "local" | "remote" }[];
  skippedNoUrl: number;
  skippedHls: number;
};

/**
 * 項目1件の共有元の種類を判定する。
 * mediaUrl が空でも mediaSource（Linkex の参照情報）を持つ項目は、
 * 直前に直リンクを解決して共有する通常のリモート動画として扱う。
 */
export function classifyItemShareSource(
  item: Pick<ScrapedItem, "mediaUrl" | "mediaSource">,
): ShareSourceKind {
  if (isUsableMediaSource(item.mediaSource)) {
    return isHlsMediaUrl(item.mediaUrl) ? "hls" : "remote";
  }
  return classifyShareSource(item.mediaUrl);
}

/**
 * ホームの結果一覧から、複数選択で共有する項目を抽出する。
 * 一覧の並び順を保ち、URL なし・HLS はスキップ件数として数える。
 */
export function planHomeShare(
  items: readonly ScrapedItem[],
  selected: ReadonlySet<string>,
): HomeSharePlan {
  const jobs: HomeSharePlan["jobs"] = [];
  let skippedNoUrl = 0;
  let skippedHls = 0;

  for (const item of items) {
    if (!selected.has(item.id)) continue;

    const kind = classifyItemShareSource(item);
    if (kind === "none") {
      skippedNoUrl += 1;
      continue;
    }
    if (kind === "hls") {
      skippedHls += 1;
      continue;
    }
    jobs.push({ item, kind });
  }

  return { jobs, skippedNoUrl, skippedHls };
}

export type ActiveDownloadLike = {
  item: { mediaUrl?: string; mediaSource?: MediaSource };
  status: string;
};

/**
 * キューで待機中・ダウンロード中の動画を集める。
 * mediaUrl があれば URL、Linkex など遅延解決の項目は参照情報のキーを使う。
 * 一括ダウンロードで二重に積まないための判定に使う。
 */
export function getActiveDownloadUrls(
  queue: readonly ActiveDownloadLike[],
): Set<string> {
  const urls = new Set<string>();

  for (const q of queue) {
    if (q.status !== "queued" && q.status !== "downloading") continue;
    const identity = getMediaIdentity(q.item);
    if (identity) urls.add(identity);
  }

  return urls;
}

export type HomeDownloadPlan = {
  targets: ScrapedItem[];
  skippedNoUrl: number;
  skippedAlreadyQueued: number;
};

/**
 * ホームの結果一覧から、一括ダウンロードでキューに追加する項目を抽出する。
 * HLS は downloadMedia が対応しているため対象に含め、mediaUrl がない項目と
 * すでにキューにある URL だけを対象外にする。
 */
export function planHomeDownload(
  items: readonly ScrapedItem[],
  selected: ReadonlySet<string>,
  activeUrls: ReadonlySet<string>,
): HomeDownloadPlan {
  const targets: ScrapedItem[] = [];
  let skippedNoUrl = 0;
  let skippedAlreadyQueued = 0;

  for (const item of items) {
    if (!selected.has(item.id)) continue;

    const identity = getMediaIdentity(item);
    if (!identity) {
      skippedNoUrl += 1;
      continue;
    }
    if (activeUrls.has(identity)) {
      skippedAlreadyQueued += 1;
      continue;
    }
    targets.push(item);
  }

  return { targets, skippedNoUrl, skippedAlreadyQueued };
}

/** 一覧の並び順のまま、選択されているエントリだけを返す。 */
export function pickSelectedEntries<T extends { id: string }>(
  entries: readonly T[],
  selected: ReadonlySet<string>,
): T[] {
  return entries.filter((entry) => selected.has(entry.id));
}

// ----------------------------------------
// 確認・結果メッセージの整形
// ----------------------------------------

/** 一括ダウンロード確認ダイアログの本文。 */
export function formatBulkDownloadConfirmMessage(
  plan: Pick<
    HomeDownloadPlan,
    "targets" | "skippedNoUrl" | "skippedAlreadyQueued"
  >,
): string {
  const lines: string[] = [];

  if (plan.targets.length > 0) {
    lines.push(`${plan.targets.length}件をダウンロードキューに追加します。`);
  } else {
    lines.push("ダウンロードできる動画がありません。");
  }

  if (plan.skippedNoUrl > 0) {
    lines.push(`動画URLがない${plan.skippedNoUrl}件は対象外です。`);
  }
  if (plan.skippedAlreadyQueued > 0) {
    lines.push(`すでにキューにある${plan.skippedAlreadyQueued}件は対象外です。`);
  }

  return lines.join("\n");
}

/** 共有できない項目の案内文（無ければ null）。 */
export function formatShareSkipNotice(plan: {
  skippedNoUrl: number;
  skippedHls: number;
}): string | null {
  const lines: string[] = [];

  if (plan.skippedHls > 0) {
    lines.push(
      `HLS形式の${plan.skippedHls}件は直接共有できません。ダウンロードしてから共有してください。`,
    );
  }
  if (plan.skippedNoUrl > 0) {
    lines.push(`動画URLがない${plan.skippedNoUrl}件は共有できません。`);
  }

  return lines.length > 0 ? lines.join("\n") : null;
}

export type ShareOutcome = {
  shared: number;
  failed: number;
  cancelled: boolean;
  skippedHls: number;
  skippedNoUrl: number;
};

/**
 * 一括共有の結果を1つのメッセージにまとめる。
 * すべて共有できてスキップ・失敗・中止が無ければ null（通知不要）。
 */
export function summarizeShareOutcome(outcome: ShareOutcome): string | null {
  const hasIssues =
    outcome.failed > 0 ||
    outcome.cancelled ||
    outcome.skippedHls > 0 ||
    outcome.skippedNoUrl > 0;

  // すべて問題なく共有できたときは、共有シート自体が完了のフィードバックになるので通知しない。
  if (!hasIssues) return null;

  const lines: string[] = [];

  if (outcome.shared > 0) lines.push(`${outcome.shared}件を共有しました。`);
  if (outcome.cancelled) lines.push("共有を途中で中止しました。");
  if (outcome.failed > 0) lines.push(`${outcome.failed}件は共有できませんでした。`);
  if (outcome.skippedHls > 0) {
    lines.push(
      `HLS形式の${outcome.skippedHls}件は直接共有できないためスキップしました。`,
    );
  }
  if (outcome.skippedNoUrl > 0) {
    lines.push(`動画URLがない${outcome.skippedNoUrl}件はスキップしました。`);
  }

  return lines.length > 0 ? lines.join("\n") : null;
}

/** 写真アプリへの一括保存の結果。 */
export function summarizePhotosSaveResult(
  saved: number,
  failed: number,
): string {
  const lines: string[] = [];

  if (saved > 0) lines.push(`${saved}件を写真アプリに保存しました。`);
  if (failed > 0) lines.push(`${failed}件は保存できませんでした。`);
  if (lines.length === 0) lines.push("保存できる動画がありませんでした。");

  return lines.join("\n");
}

/** ライブラリからの一括削除の確認本文。 */
export function formatBulkDeleteConfirmMessage(count: number): string {
  const safe =
    typeof count === "number" && Number.isFinite(count) && count > 0
      ? Math.floor(count)
      : 0;
  return `${safe}件の動画をライブラリから削除します。この操作は取り消せません。`;
}

/** ライブラリからの一括削除の結果。 */
export function summarizeBulkDeleteResult(
  deleted: number,
  failed: number,
): string {
  const lines: string[] = [];

  if (deleted > 0) lines.push(`${deleted}件を削除しました。`);
  if (failed > 0) lines.push(`${failed}件は削除できませんでした。`);
  if (lines.length === 0) lines.push("削除できる動画がありませんでした。");

  return lines.join("\n");
}
