/**
 * Verification script for src/lib/app-library-rules.ts.
 *
 * Run: bun src/lib/tests/app-library.ts
 */

import {
  createLibraryEntryId,
  createLibraryFileName,
  filterExistingLibraryEntries,
  formatLibrarySummary,
  isSafeLibraryFileName,
  isUriInsideDirectory,
  libraryEntryToPlayableItem,
  parseLibraryIndexJson,
  pickAvailableFileName,
  sanitizeLibraryFileName,
  sortLibraryEntriesNewestFirst,
  summarizeLibrary,
  type LibraryEntry,
} from "../app-library-rules";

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

function entry(overrides: Partial<LibraryEntry> = {}): LibraryEntry {
  return {
    id: "1700000000000_abc123",
    title: "test video",
    fileName: "1700000000000_abc123_video.mp4",
    createdAt: 1700000000000,
    ...overrides,
  };
}

// isSafeLibraryFileName
eq("isSafeLibraryFileName: normal", isSafeLibraryFileName("video.mp4"), true);
eq("isSafeLibraryFileName: empty", isSafeLibraryFileName(""), false);
eq("isSafeLibraryFileName: dot", isSafeLibraryFileName("."), false);
eq("isSafeLibraryFileName: dotdot", isSafeLibraryFileName(".."), false);
eq("isSafeLibraryFileName: slash", isSafeLibraryFileName("a/b.mp4"), false);
eq("isSafeLibraryFileName: backslash", isSafeLibraryFileName("a\\b.mp4"), false);
eq("isSafeLibraryFileName: traversal", isSafeLibraryFileName("../x.mp4"), false);
eq("isSafeLibraryFileName: null byte", isSafeLibraryFileName("a\0b.mp4"), false);

// parseLibraryIndexJson
eq("parse: empty text", parseLibraryIndexJson(""), { entries: [], needsRepair: false });
eq("parse: null", parseLibraryIndexJson(null), { entries: [], needsRepair: false });
eq("parse: broken json", parseLibraryIndexJson("{oops"), { entries: [], needsRepair: true });
eq("parse: object instead of array", parseLibraryIndexJson('{"a":1}'), {
  entries: [],
  needsRepair: true,
});
eq("parse: empty array", parseLibraryIndexJson("[]"), { entries: [], needsRepair: false });

const valid = entry();
eq(
  "parse: valid entry",
  parseLibraryIndexJson(JSON.stringify([valid])),
  { entries: [valid], needsRepair: false },
);

eq(
  "parse: drops invalid entries but keeps valid ones",
  parseLibraryIndexJson(
    JSON.stringify([
      valid,
      { ...entry({ id: "bad-file" }), fileName: "../escape.mp4" },
      { id: "missing-fields" },
      { ...entry({ id: "negative-size" }), size: -10 },
      { ...entry({ id: "nan-created" }), createdAt: Number.NaN },
    ]),
  ),
  { entries: [valid], needsRepair: true },
);

eq(
  "parse: drops duplicate ids",
  parseLibraryIndexJson(
    JSON.stringify([valid, entry({ title: "duplicate" })]),
  ),
  { entries: [valid], needsRepair: true },
);

eq(
  "parse: strips unknown keys",
  parseLibraryIndexJson(
    JSON.stringify([{ ...valid, extra: "ignored" }]),
  ),
  { entries: [valid], needsRepair: false },
);

eq(
  "parse: optional fields kept",
  parseLibraryIndexJson(
    JSON.stringify([
      {
        ...valid,
        mimeType: "video/mp4",
        size: 1024,
        qualityLabel: "1080p",
        pageUrl: "https://example.com/p",
        sourceUrl: "https://example.com/v.mp4",
        thumbnailUrl: "https://example.com/t.jpg",
      },
    ]),
  ),
  {
    entries: [
      {
        id: valid.id,
        title: valid.title,
        fileName: valid.fileName,
        mimeType: "video/mp4",
        size: 1024,
        qualityLabel: "1080p",
        pageUrl: "https://example.com/p",
        sourceUrl: "https://example.com/v.mp4",
        thumbnailUrl: "https://example.com/t.jpg",
        createdAt: valid.createdAt,
      },
    ],
    needsRepair: false,
  },
);

// filterExistingLibraryEntries
const a = entry({ id: "a", fileName: "a.mp4" });
const b = entry({ id: "b", fileName: "b.mp4" });
eq(
  "filterExisting: removes orphans",
  filterExistingLibraryEntries([a, b], (name) => name === "b.mp4"),
  [b],
);
eq(
  "filterExisting: exists throwing counts as missing",
  filterExistingLibraryEntries([a, b], () => {
    throw new Error("stat failed");
  }),
  [],
);

// sortLibraryEntriesNewestFirst
const old = entry({ id: "old", createdAt: 100 });
const mid = entry({ id: "mid", createdAt: 200 });
const newest = entry({ id: "new", createdAt: 300 });
const tieA = entry({ id: "tie-a", createdAt: 200 });
const tieB = entry({ id: "tie-b", createdAt: 200 });
eq(
  "sort: newest first with id tie-break",
  sortLibraryEntriesNewestFirst([old, newest, tieB, mid, tieA]).map((e) => e.id),
  ["new", "mid", "tie-a", "tie-b", "old"],
);
const original = [old, newest];
sortLibraryEntriesNewestFirst(original);
eq("sort: does not mutate input", original.map((e) => e.id), ["old", "new"]);

// createLibraryEntryId
eq(
  "createLibraryEntryId: deterministic",
  createLibraryEntryId(1700000000000, () => 0.123456),
  `1700000000000_${(0.123456).toString(36).slice(2, 8).padEnd(6, "0")}`,
);
eq(
  "createLibraryEntryId: invalid timestamp falls back to number",
  /^\d+_[a-z0-9]{6}$/.test(createLibraryEntryId(Number.NaN, () => 0.5)),
  true,
);

// sanitizeLibraryFileName
eq("sanitize: normal", sanitizeLibraryFileName("video.mp4"), "video.mp4");
eq("sanitize: path stripped", sanitizeLibraryFileName("a/b/c video.mp4"), "c video.mp4");
eq("sanitize: backslash path stripped", sanitizeLibraryFileName("a\\b.mp4"), "b.mp4");
eq("sanitize: illegal chars replaced", sanitizeLibraryFileName('a:b*c?d"e<f>g|h.mp4'), "a_b_c_d_e_f_g_h.mp4");
eq("sanitize: leading dots removed", sanitizeLibraryFileName("...hidden.mp4"), "hidden.mp4");
eq("sanitize: empty", sanitizeLibraryFileName(""), "video.mp4");
eq("sanitize: null", sanitizeLibraryFileName(null), "video.mp4");
eq("sanitize: dot only", sanitizeLibraryFileName("."), "video.mp4");
eq("sanitize: dotdot", sanitizeLibraryFileName(".."), "video.mp4");

// createLibraryFileName
eq(
  "createLibraryFileName: prefixes id",
  createLibraryFileName("1700000000000_abc123", "video.mp4"),
  "1700000000000_abc123_video.mp4",
);
eq(
  "createLibraryFileName: uncovers original name with path",
  createLibraryFileName("id1", "../../etc/passwd.mp4"),
  "id1_passwd.mp4",
);
eq(
  "createLibraryFileName: keeps extension under length limit",
  createLibraryFileName("id1", `${"a".repeat(200)}.mov`).endsWith(".mov"),
  true,
);
eq(
  "createLibraryFileName: length limited",
  createLibraryFileName("id1", `${"a".repeat(200)}.mov`).length <= 120,
  true,
);
eq(
  "createLibraryFileName: unsafe id sanitized",
  isSafeLibraryFileName(createLibraryFileName("../evil", "video.mp4")),
  true,
);

// pickAvailableFileName
eq(
  "pickAvailableFileName: free name used as-is",
  pickAvailableFileName("a.mp4", () => false),
  "a.mp4",
);
eq(
  "pickAvailableFileName: appends _2 on conflict",
  pickAvailableFileName("a.mp4", (name) => name === "a.mp4"),
  "a_2.mp4",
);
{
  const taken = new Set(["a.mp4", "a_2.mp4", "a_3.mp4"]);
  eq(
    "pickAvailableFileName: finds next free number",
    pickAvailableFileName("a.mp4", (name) => taken.has(name)),
    "a_4.mp4",
  );
}
eq(
  "pickAvailableFileName: no extension",
  pickAvailableFileName("video", (name) => name === "video"),
  "video_2",
);
{
  const result = pickAvailableFileName("a.mp4", () => true, 3);
  eq(
    "pickAvailableFileName: never returns an existing name",
    result !== "a.mp4" && result.startsWith("a_") && result.endsWith(".mp4"),
    true,
  );
}

// libraryEntryToPlayableItem
eq(
  "libraryEntryToPlayableItem: maps fields",
  libraryEntryToPlayableItem(
    entry({
      id: "lib1",
      title: "saved",
      pageUrl: "https://example.com/p",
      thumbnailUrl: "https://example.com/t.jpg",
      sourceUrl: "https://example.com/v.mp4",
    }),
    "file:///documents/library/x.mp4",
  ),
  {
    id: "lib1",
    title: "saved",
    pageUrl: "https://example.com/p",
    mediaUrl: "file:///documents/library/x.mp4",
    image: "https://example.com/t.jpg",
  },
);
eq(
  "libraryEntryToPlayableItem: missing pageUrl becomes empty string",
  libraryEntryToPlayableItem(entry({ pageUrl: undefined }), "file:///x.mp4").pageUrl,
  "",
);

// summarizeLibrary / formatLibrarySummary
eq("summarize: empty", summarizeLibrary([]), { count: 0, totalBytes: 0 });
eq(
  "summarize: sums valid sizes only",
  summarizeLibrary([
    entry({ id: "1", size: 1000 }),
    entry({ id: "2", size: 2000 }),
    entry({ id: "3" }),
    entry({ id: "4", size: Number.NaN }),
    entry({ id: "5", size: -5 }),
  ]),
  { count: 5, totalBytes: 3000 },
);
eq("formatLibrarySummary: empty", formatLibrarySummary([]), "0件・0 B");
eq(
  "formatLibrarySummary: count and size",
  formatLibrarySummary([
    entry({ id: "1", size: 1024 * 1024 * 1024 }),
    entry({ id: "2", size: 1024 * 1024 }),
  ]),
  "2件・1.0 GB",
);
eq(
  "formatLibrarySummary: count only",
  formatLibrarySummary([entry({ id: "1" }), entry({ id: "2" })]),
  "2件・0 B",
);

// isUriInsideDirectory
const cacheDir = "file:///var/mobile/Containers/Data/Application/ABC/Library/Caches/";
eq(
  "isUriInsideDirectory: file directly under dir",
  isUriInsideDirectory(`${cacheDir}video.mp4`, cacheDir),
  true,
);
eq(
  "isUriInsideDirectory: nested file",
  isUriInsideDirectory(`${cacheDir}hls_1/seg.mp4`, cacheDir),
  true,
);
eq(
  "isUriInsideDirectory: dir without trailing slash",
  isUriInsideDirectory(`${cacheDir}video.mp4`, cacheDir.slice(0, -1)),
  true,
);
eq(
  "isUriInsideDirectory: directory itself is not inside",
  isUriInsideDirectory(cacheDir, cacheDir),
  false,
);
eq(
  "isUriInsideDirectory: library file is not in cache",
  isUriInsideDirectory(
    "file:///var/mobile/Containers/Data/Application/ABC/Documents/library/x.mp4",
    cacheDir,
  ),
  false,
);
eq(
  "isUriInsideDirectory: sibling with same prefix",
  isUriInsideDirectory(
    "file:///var/mobile/Containers/Data/Application/ABC/Library/Caches2/video.mp4",
    cacheDir,
  ),
  false,
);
eq("isUriInsideDirectory: empty inputs", isUriInsideDirectory("", cacheDir), false);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} app-library test(s) failed`);
}

console.log(`All ${passed} app-library checks passed`);
