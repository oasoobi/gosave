import type { ScrapedItem } from "@/engine/types";

/**
 * ResultsList のフォルダ分け・開閉のための純粋関数。
 *
 * - folderPath を持つ項目が1件もなければ hasFolders=false で、従来どおりの平坦な並びになる
 * - フォルダは最初から開いた状態（collapsed にキーが入っていない状態）で表示する
 * - 開閉状態はフォルダのフルパスごとのキー（folderKey）の集合で持つ
 */

export interface FolderEntry {
  key: string;
  item: ScrapedItem;
}

export interface FolderNode<E extends FolderEntry = FolderEntry> {
  /** ルートからのフォルダ名の並び */
  path: string[];
  /** 開閉状態のキー（path を一意に表す） */
  key: string;
  /** 表示名（path の最後） */
  name: string;
  /** トップレベルのフォルダは 0 */
  depth: number;
  /** このフォルダ直下の項目（並び順を保持） */
  entries: E[];
  /** 子フォルダ（初出順） */
  children: FolderNode<E>[];
  /** このフォルダ以下の項目数（子フォルダの中も含む） */
  count: number;
}

export interface FolderBoard<E extends FolderEntry = FolderEntry> {
  /** folderPath を持つ項目が1件でもあるか */
  hasFolders: boolean;
  /** フォルダに属さない項目（フォルダより先頭にそのまま並べる） */
  rootEntries: E[];
  folders: FolderNode<E>[];
}

export type FolderListRow<E extends FolderEntry = FolderEntry> =
  | { kind: "item"; key: string; entry: E }
  | { kind: "folder"; key: string; node: FolderNode<E>; collapsed: boolean };

export type FolderGridRow<E extends FolderEntry = FolderEntry> =
  | { kind: "folder"; key: string; node: FolderNode<E>; collapsed: boolean }
  | { kind: "row"; key: string; entries: E[] };

export const GRID_COLUMNS = 2;

/** フォルダのフルパスから開閉状態・React key 用の一意なキーを作る */
export function folderKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

/** folderPath を空要素・前後空白を除いた形に整える。中身が無ければ undefined（ルート扱い） */
export function normalizeFolderPath(
  path: readonly string[] | undefined,
): string[] | undefined {
  if (!Array.isArray(path)) return undefined;

  const segments = path
    .map((segment) => (typeof segment === "string" ? segment.trim() : ""))
    .filter((segment) => segment.length > 0);

  return segments.length > 0 ? segments : undefined;
}

/**
 * 項目の並びをフォルダの木に分ける。
 * フォルダと項目の順序は最初に現れた順を保つ。
 */
export function buildFolderBoard<E extends FolderEntry>(
  entries: readonly E[],
): FolderBoard<E> {
  const rootEntries: E[] = [];
  const folders: FolderNode<E>[] = [];
  let hasFolders = false;

  for (const entry of entries) {
    const path = normalizeFolderPath(entry.item.folderPath);
    if (!path) {
      rootEntries.push(entry);
      continue;
    }

    hasFolders = true;

    let siblings = folders;
    let prefix: string[] = [];
    let target: FolderNode<E> | undefined;

    for (let i = 0; i < path.length; i += 1) {
      const segment = path[i];
      prefix = [...prefix, segment];

      let node = siblings.find((candidate) => candidate.name === segment);
      if (!node) {
        node = {
          path: prefix,
          key: folderKey(prefix),
          name: segment,
          depth: prefix.length - 1,
          entries: [],
          children: [],
          count: 0,
        };
        siblings.push(node);
      }

      if (i < path.length - 1) siblings = node.children;
      target = node;
    }

    target?.entries.push(entry);
  }

  if (!hasFolders) {
    return { hasFolders: false, rootEntries: [...entries], folders: [] };
  }

  const countSubtree = (node: FolderNode<E>): number => {
    let total = node.entries.length;
    for (const child of node.children) total += countSubtree(child);
    node.count = total;
    return total;
  };

  for (const folder of folders) countSubtree(folder);

  return { hasFolders: true, rootEntries, folders };
}

/** リスト表示用の行（フォルダ見出し＋項目）を、開閉状態を反映して並べる */
export function buildListRows<E extends FolderEntry>(
  board: FolderBoard<E>,
  collapsed: ReadonlySet<string>,
): FolderListRow<E>[] {
  const rows: FolderListRow<E>[] = [];

  const pushItems = (list: readonly E[]) => {
    for (const entry of list) {
      rows.push({ kind: "item", key: entry.key, entry });
    }
  };

  const visit = (node: FolderNode<E>) => {
    const isCollapsed = collapsed.has(node.key);
    rows.push({
      kind: "folder",
      key: `folder:${node.key}`,
      node,
      collapsed: isCollapsed,
    });
    if (isCollapsed) return;

    pushItems(node.entries);
    for (const child of node.children) visit(child);
  };

  pushItems(board.rootEntries);
  for (const folder of board.folders) visit(folder);

  return rows;
}

/**
 * グリッド表示用の行。フォルダ見出しは1行を使い、項目は2列ずつに区切る。
 * フォルダをまたいで2列の組を作らない。
 */
export function buildGridRows<E extends FolderEntry>(
  board: FolderBoard<E>,
  collapsed: ReadonlySet<string>,
): FolderGridRow<E>[] {
  const rows: FolderGridRow<E>[] = [];

  const pushItems = (list: readonly E[]) => {
    for (let i = 0; i < list.length; i += GRID_COLUMNS) {
      const chunk = list.slice(i, i + GRID_COLUMNS);
      rows.push({
        kind: "row",
        key: chunk.map((entry) => entry.key).join("|"),
        entries: chunk,
      });
    }
  };

  const visit = (node: FolderNode<E>) => {
    const isCollapsed = collapsed.has(node.key);
    rows.push({
      kind: "folder",
      key: `folder:${node.key}`,
      node,
      collapsed: isCollapsed,
    });
    if (isCollapsed) return;

    pushItems(node.entries);
    for (const child of node.children) visit(child);
  };

  pushItems(board.rootEntries);
  for (const folder of board.folders) visit(folder);

  return rows;
}

/** フォルダの開閉を切り替えた新しい集合を返す（元の集合は変更しない） */
export function toggleFolderKey(
  collapsed: ReadonlySet<string>,
  key: string,
): Set<string> {
  const next = new Set(collapsed);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  return next;
}
