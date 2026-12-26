/**
 * Verification script for src/lib/folder-groups.ts.
 *
 * Run: bun src/lib/tests/folder-groups.ts
 */

import type { ScrapedItem } from "../../engine/types";
import {
  buildFolderBoard,
  buildGridRows,
  buildListRows,
  folderKey,
  GRID_COLUMNS,
  normalizeFolderPath,
  toggleFolderKey,
  type FolderEntry,
} from "../folder-groups";

let passed = 0;
const failures: string[] = [];

function eq<T>(name: string, actual: T, expected: T): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
    return;
  }
  failures.push(`${name}: expected ${e}, got ${a}`);
  console.error(`FAIL ${name}: expected ${e}, got ${a}`);
}

function ok(name: string, condition: boolean): void {
  if (condition) {
    passed++;
    return;
  }
  failures.push(`${name}: expected truthy, got false`);
  console.error(`FAIL ${name}: expected truthy, got false`);
}

function item(id: string, folderPath?: string[]): ScrapedItem {
  return {
    id,
    title: `${id}.mp4`,
    pageUrl: `https://gofile.io/d/${id}`,
    mediaUrl: `https://example.test/${id}.mp4`,
    folderPath,
  };
}

function entry(id: string, folderPath?: string[]): FolderEntry {
  return { key: `k-${id}`, item: item(id, folderPath) };
}

const ids = (rows: { kind: string; entry?: FolderEntry; node?: { name: string } }[]) =>
  rows.map((row) =>
    row.kind === "item"
      ? row.entry!.item.id
      : `[${row.node!.name}]`,
  );

// ---- normalizeFolderPath ----
{
  eq("normalize: undefined", normalizeFolderPath(undefined), undefined);
  eq("normalize: empty array", normalizeFolderPath([]), undefined);
  eq("normalize: blank segments", normalizeFolderPath(["", "   "]), undefined);
  eq("normalize: trims segments", normalizeFolderPath([" A ", "B"]), ["A", "B"]);
  eq("normalize: drops blank segments", normalizeFolderPath(["", "A", " "]), ["A"]);
  eq("normalize: single", normalizeFolderPath(["A"]), ["A"]);
  eq(
    "normalize: keeps slash inside a name as one segment",
    normalizeFolderPath(["A/B", "C"]),
    ["A/B", "C"],
  );

  eq("folderKey: stable", folderKey(["A", "B"]), folderKey(["A", "B"]));
  ok("folderKey: differs for nested vs flat", folderKey(["A", "B"]) !== folderKey(["A/B"]));
}

// ---- no folderPath: identical flat rendering ----
{
  const entries = [entry("v1"), entry("v2"), entry("v3"), entry("v4"), entry("v5")];
  const board = buildFolderBoard(entries);

  eq("flat: hasFolders false", board.hasFolders, false);
  eq("flat: rootEntries keep all entries", board.rootEntries.map((e) => e.key), entries.map((e) => e.key));
  eq("flat: no folders", board.folders, []);

  const collapsed = new Set<string>(["anything"]);
  const listRows = buildListRows(board, collapsed);
  eq(
    "flat: list rows are the original entries with the same keys",
    listRows.map((r) => (r.kind === "item" ? [r.key, r.entry.key] : null)),
    entries.map((e) => [e.key, e.key]),
  );
  eq("flat: list rows are all items", ids(listRows), ["v1", "v2", "v3", "v4", "v5"]);

  const gridRows = buildGridRows(board, collapsed);
  eq("flat: grid chunk size is 2", GRID_COLUMNS, 2);
  eq(
    "flat: grid rows match legacy pairing",
    gridRows.map((r) => (r.kind === "row" ? [r.key, r.entries.map((e) => e.key)] : null)),
    [
      ["k-v1|k-v2", ["k-v1", "k-v2"]],
      ["k-v3|k-v4", ["k-v3", "k-v4"]],
      ["k-v5", ["k-v5"]],
    ],
  );
}

// ---- mixed root items + folders (default expanded) ----
{
  const entries = [
    entry("r1"),
    entry("a1", ["フォルダA"]),
    entry("r2"),
    entry("b1", ["フォルダB"]),
    entry("a2", ["フォルダA"]),
  ];
  const board = buildFolderBoard(entries);

  eq("mixed: hasFolders true", board.hasFolders, true);
  eq("mixed: root entries only", board.rootEntries.map((e) => e.item.id), ["r1", "r2"]);
  eq("mixed: folders in first appearance order", board.folders.map((f) => f.name), ["フォルダA", "フォルダB"]);
  eq("mixed: folder A entries in order", board.folders[0].entries.map((e) => e.item.id), ["a1", "a2"]);
  eq("mixed: folder A path", board.folders[0].path, ["フォルダA"]);
  eq("mixed: folder A key", board.folders[0].key, folderKey(["フォルダA"]));
  eq("mixed: folder A depth", board.folders[0].depth, 0);
  eq("mixed: folder A count", board.folders[0].count, 2);
  eq("mixed: folder B count", board.folders[1].count, 1);

  // 初期状態 = 空の collapsed セット = すべて開いている
  const initial = new Set<string>();
  const rows = buildListRows(board, initial);
  eq(
    "mixed: default expanded rows",
    ids(rows),
    ["r1", "r2", "[フォルダA]", "a1", "a2", "[フォルダB]", "b1"],
  );
  eq("mixed: folder header collapsed=false", rows[2].kind === "folder" && rows[2].collapsed, false);

  const grid = buildGridRows(board, initial);
  eq(
    "mixed grid: root items pair, folder sections separate",
    grid.map((r) =>
      r.kind === "folder"
        ? `[${r.node.name}]`
        : r.entries.map((e) => e.item.id).join("+"),
    ),
    ["r1+r2", "[フォルダA]", "a1+a2", "[フォルダB]", "b1"],
  );
  eq(
    "mixed grid: folder header has its own key",
    grid[1].kind === "folder" && grid[1].key,
    "folder:" + folderKey(["フォルダA"]),
  );
  eq(
    "mixed grid: row keys are distinct",
    new Set(grid.map((r) => r.key)).size,
    grid.length,
  );

  // フォルダA を畳む → A の項目だけ消え、B はそのまま開いている
  const collapsedA = toggleFolderKey(initial, board.folders[0].key);
  eq("toggle: original set is not mutated", initial.size, 0);
  eq("toggle: adds key", collapsedA.has(board.folders[0].key), true);
  const rowsCollapsedA = buildListRows(board, collapsedA);
  eq(
    "collapse A: only A items hidden",
    ids(rowsCollapsedA),
    ["r1", "r2", "[フォルダA]", "[フォルダB]", "b1"],
  );
  eq(
    "collapse A: header collapsed=true",
    rowsCollapsedA[2].kind === "folder" && rowsCollapsedA[2].collapsed,
    true,
  );
  eq(
    "collapse A grid: A items hidden",
    buildGridRows(board, collapsedA).map((r) =>
      r.kind === "folder" ? `[${r.node.name}]` : r.entries.map((e) => e.item.id).join("+"),
    ),
    ["r1+r2", "[フォルダA]", "[フォルダB]", "b1"],
  );

  // もう一度タップで元に戻る
  const expandedAgain = toggleFolderKey(collapsedA, board.folders[0].key);
  eq("toggle again: removes key", expandedAgain.has(board.folders[0].key), false);
  eq(
    "expand A: rows restored",
    ids(buildListRows(board, expandedAgain)),
    ["r1", "r2", "[フォルダA]", "a1", "a2", "[フォルダB]", "b1"],
  );

  // B だけ畳む（A は開いたまま）
  const collapsedB = toggleFolderKey(initial, board.folders[1].key);
  eq(
    "collapse B: only B hidden",
    ids(buildListRows(board, collapsedB)),
    ["r1", "r2", "[フォルダA]", "a1", "a2", "[フォルダB]"],
  );
}

// ---- nested folders ----
{
  const entries = [
    entry("r1"),
    entry("a1", ["A"]),
    entry("ab1", ["A", "B"]),
    entry("abc1", ["A", "B", "C"]),
    entry("b1", ["A", "B2"]),
    entry("x1", ["X"]),
  ];
  const board = buildFolderBoard(entries);

  const nodeA = board.folders[0];
  eq("nested: top folders", board.folders.map((f) => f.name), ["A", "X"]);
  eq("nested: A children", nodeA.children.map((c) => c.name), ["B", "B2"]);
  eq("nested: B children", nodeA.children[0].children.map((c) => c.name), ["C"]);
  eq("nested: B depth", nodeA.children[0].depth, 1);
  eq("nested: C depth", nodeA.children[0].children[0].depth, 2);
  eq("nested: C path", nodeA.children[0].children[0].path, ["A", "B", "C"]);
  eq("nested: A total count includes descendants", nodeA.count, 4);
  eq("nested: B total count", nodeA.children[0].count, 2);
  eq("nested: X count", board.folders[1].count, 1);

  const empty = new Set<string>();
  eq(
    "nested: default expanded rows (pre-order)",
    ids(buildListRows(board, empty)),
    ["r1", "[A]", "a1", "[B]", "ab1", "[C]", "abc1", "[B2]", "b1", "[X]", "x1"],
  );

  // B だけ畳む → C 見出しごと消えるが A の項目は残る
  const collapsedB = toggleFolderKey(empty, nodeA.children[0].key);
  eq(
    "nested collapse B: hides B, C and their items",
    ids(buildListRows(board, collapsedB)),
    ["r1", "[A]", "a1", "[B]", "[B2]", "b1", "[X]", "x1"],
  );

  // A を畳む → 配下の B/B2/C もすべて見えなくなる
  const collapsedA = toggleFolderKey(empty, nodeA.key);
  eq(
    "nested collapse A: hides all descendants",
    ids(buildListRows(board, collapsedA)),
    ["r1", "[A]", "[X]", "x1"],
  );
  eq(
    "nested collapse A grid: hides all descendants",
    buildGridRows(board, collapsedA).map((r) =>
      r.kind === "folder" ? `[${r.node.name}]` : r.entries.map((e) => e.item.id).join("+"),
    ),
    ["r1", "[A]", "[X]", "x1"],
  );

  // 同じ名前のフォルダでも親が違えば別々に開閉できる
  const sameName = buildFolderBoard([
    entry("p1", ["P", "Sub"]),
    entry("q1", ["Q", "Sub"]),
  ]);
  const pSub = sameName.folders[0].children[0];
  const qSub = sameName.folders[1].children[0];
  ok("same name: different keys for different parents", pSub.key !== qSub.key);
  eq("same name: paths", [pSub.path, qSub.path], [["P", "Sub"], ["Q", "Sub"]]);
  const collapsedPSub = toggleFolderKey(new Set<string>(), pSub.key);
  eq(
    "same name: collapsing one does not collapse the other",
    ids(buildListRows(sameName, collapsedPSub)),
    ["[P]", "[Sub]", "[Q]", "[Sub]", "q1"],
  );
}

// ---- grid chunking inside folders ----
{
  const entries = [
    entry("r1"),
    entry("r2"),
    entry("r3"),
    entry("a1", ["A"]),
    entry("a2", ["A"]),
    entry("a3", ["A"]),
    entry("b1", ["B"]),
  ];
  const board = buildFolderBoard(entries);
  const grid = buildGridRows(board, new Set<string>());
  eq(
    "grid: pairs never cross folder boundaries",
    grid.map((r) =>
      r.kind === "folder" ? `[${r.node.name}]` : r.entries.map((e) => e.item.id).join("+"),
    ),
    ["r1+r2", "r3", "[A]", "a1+a2", "a3", "[B]", "b1"],
  );
}

// ---- blank folderPath treated as root ----
{
  const entries = [entry("r1", []), entry("r2", ["  "]), entry("a1", [" A "])];
  const board = buildFolderBoard(entries);
  eq("blank path: treated as root", board.rootEntries.map((e) => e.item.id), ["r1", "r2"]);
  eq("blank path: folder name is trimmed", board.folders.map((f) => f.name), ["A"]);
  eq("blank path: folder path is trimmed", board.folders[0].entries.map((e) => e.item.id), ["a1"]);
}

// ---- result keys survive collapse/expand (selection and swipe stay intact) ----
{
  const entries = [entry("r1"), entry("a1", ["A"]), entry("a2", ["A"])];
  const board = buildFolderBoard(entries);
  const open = buildListRows(board, new Set<string>());
  const closed = buildListRows(board, toggleFolderKey(new Set<string>(), board.folders[0].key));
  eq(
    "keys: item rows keep the same entry key when expanded",
    open.filter((r) => r.kind === "item").map((r) => r.key),
    ["k-r1", "k-a1", "k-a2"],
  );
  eq(
    "keys: folder header key is stable when collapsed",
    [open[1].key, closed[1].key],
    ["folder:" + folderKey(["A"]), "folder:" + folderKey(["A"])],
  );
  eq(
    "keys: folder header key never collides with an item key",
    new Set(open.map((r) => r.key)).size,
    open.length,
  );
}

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} folder-groups test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} folder-groups checks passed`);
