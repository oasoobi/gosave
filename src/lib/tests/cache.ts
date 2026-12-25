/**
 * Verification script for src/lib/cache-rules.ts.
 *
 * Run: bun src/lib/tests/cache.ts
 */

import {
  computeFreedStats,
  formatCacheStats,
  isCacheVideoFileName,
  isGosaveTempImageName,
  isHlsTempDirName,
  isMultiShareTempDirName,
  isSafeEntryName,
  isStartupCleanupTarget,
} from "../cache-rules";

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

// isSafeEntryName
eq("isSafeEntryName: normal", isSafeEntryName("video.mp4"), true);
eq("isSafeEntryName: empty", isSafeEntryName(""), false);
eq("isSafeEntryName: dot", isSafeEntryName("."), false);
eq("isSafeEntryName: dotdot", isSafeEntryName(".."), false);
eq("isSafeEntryName: slash", isSafeEntryName("a/b"), false);
eq("isSafeEntryName: backslash", isSafeEntryName("a\\b"), false);
eq("isSafeEntryName: null byte", isSafeEntryName("a\0b"), false);

// isHlsTempDirName
eq(
  "isHlsTempDirName: generated name",
  isHlsTempDirName("hls_1730000000000_ab12cd34"),
  true,
);
eq("isHlsTempDirName: prefix only", isHlsTempDirName("hls_"), false);
eq("isHlsTempDirName: not prefix", isHlsTempDirName("xhls_123_ab"), false);
eq("isHlsTempDirName: path separator", isHlsTempDirName("hls_1/ab"), false);

// isMultiShareTempDirName
eq(
  "isMultiShareTempDirName: generated name",
  isMultiShareTempDirName("multi-share-1735000000000-i00000"),
  true,
);
eq(
  "isMultiShareTempDirName: prefix only",
  isMultiShareTempDirName("multi-share-"),
  false,
);
eq(
  "isMultiShareTempDirName: non-numeric timestamp",
  isMultiShareTempDirName("multi-share-abc-def"),
  false,
);
eq(
  "isMultiShareTempDirName: missing random part",
  isMultiShareTempDirName("multi-share-1735000000000-"),
  false,
);
eq(
  "isMultiShareTempDirName: uppercase random part",
  isMultiShareTempDirName("multi-share-1735000000000-ABC123"),
  false,
);
eq(
  "isMultiShareTempDirName: path separator",
  isMultiShareTempDirName("multi-share-1-ab/cd"),
  false,
);
eq(
  "isMultiShareTempDirName: other prefix",
  isMultiShareTempDirName("hls_1735000000000_ab12cd34"),
  false,
);

// isGosaveTempImageName
eq(
  "isGosaveTempImageName: jpg",
  isGosaveTempImageName("gosave-1730000000000.jpg"),
  true,
);
eq(
  "isGosaveTempImageName: upper extension",
  isGosaveTempImageName("gosave-1730000000000.JPEG"),
  true,
);
eq(
  "isGosaveTempImageName: unsupported extension",
  isGosaveTempImageName("gosave-1730000000000.mp4"),
  false,
);
eq(
  "isGosaveTempImageName: non-numeric timestamp",
  isGosaveTempImageName("gosave-abc.jpg"),
  false,
);
eq(
  "isGosaveTempImageName: another prefix",
  isGosaveTempImageName("photo-1730000000000.jpg"),
  false,
);

// isCacheVideoFileName
eq("isCacheVideoFileName: mp4", isCacheVideoFileName("title_123.mp4"), true);
eq("isCacheVideoFileName: mov uppercase", isCacheVideoFileName("clip.MOV"), true);
eq("isCacheVideoFileName: mkv", isCacheVideoFileName("clip.mkv"), true);
eq("isCacheVideoFileName: jpg", isCacheVideoFileName("clip.jpg"), false);
eq("isCacheVideoFileName: no extension", isCacheVideoFileName("video"), false);
eq("isCacheVideoFileName: dot only", isCacheVideoFileName(".mp4"), false);
eq("isCacheVideoFileName: path", isCacheVideoFileName("a/b.mp4"), false);

// isStartupCleanupTarget
eq(
  "cleanup target: hls temp dir",
  isStartupCleanupTarget("hls_1730000000000_ab12cd34", "directory"),
  true,
);
eq(
  "cleanup target: multi-share temp dir",
  isStartupCleanupTarget("multi-share-1735000000000-i00000", "directory"),
  true,
);
eq(
  "cleanup target: ImageManipulator dir",
  isStartupCleanupTarget("ImageManipulator", "directory"),
  true,
);
eq(
  "cleanup target: multi-share dir is not a file target",
  isStartupCleanupTarget("multi-share-1735000000000-i00000", "file"),
  false,
);
eq(
  "cleanup target: expo-image cache dir left alone",
  isStartupCleanupTarget("ExponentImagePicker", "directory"),
  false,
);
eq(
  "cleanup target: video file",
  isStartupCleanupTarget("title_123.mp4", "file"),
  true,
);
eq(
  "cleanup target: gosave temp image",
  isStartupCleanupTarget("gosave-1730000000000.png", "file"),
  true,
);
eq(
  "cleanup target: image is not a directory target",
  isStartupCleanupTarget("gosave-1730000000000.png", "directory"),
  false,
);
eq(
  "cleanup target: hls dir is not a file target",
  isStartupCleanupTarget("hls_1730000000000_ab12cd34", "file"),
  false,
);
eq(
  "cleanup target: unknown file left alone",
  isStartupCleanupTarget("link-history.json", "file"),
  false,
);
eq(
  "cleanup target: unknown directory left alone",
  isStartupCleanupTarget("something", "directory"),
  false,
);

// formatCacheStats
eq("formatCacheStats: zero", formatCacheStats({ bytes: 0, entries: 0 }), "0 B・0項目");
eq(
  "formatCacheStats: bytes and comma-separated entries",
  formatCacheStats({ bytes: 1024 * 1024 * 1024, entries: 1398 }),
  "1.0 GB・1,398項目",
);
eq(
  "formatCacheStats: small bytes",
  formatCacheStats({ bytes: 1536, entries: 3 }),
  "1.5 KB・3項目",
);
eq(
  "formatCacheStats: rounds entry count down",
  formatCacheStats({ bytes: 10, entries: 2.9 }),
  "10 B・2項目",
);
eq(
  "formatCacheStats: invalid and negative values clamped",
  formatCacheStats({ bytes: Number.NaN, entries: -5 }),
  "0 B・0項目",
);
eq("formatCacheStats: null", formatCacheStats(null), "0 B・0項目");
eq("formatCacheStats: undefined", formatCacheStats(undefined), "0 B・0項目");

// computeFreedStats
eq(
  "computeFreedStats: normal diff",
  computeFreedStats({ bytes: 1000, entries: 10 }, { bytes: 400, entries: 3 }),
  { freedBytes: 600, removedFiles: 7 },
);
eq(
  "computeFreedStats: growth never negative",
  computeFreedStats({ bytes: 100, entries: 2 }, { bytes: 300, entries: 5 }),
  { freedBytes: 0, removedFiles: 0 },
);
eq(
  "computeFreedStats: identical",
  computeFreedStats({ bytes: 500, entries: 1 }, { bytes: 500, entries: 1 }),
  { freedBytes: 0, removedFiles: 0 },
);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} cache test(s) failed`);
}

console.log(`All ${passed} cache checks passed`);
