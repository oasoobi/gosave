/**
 * Verification script for src/lib/download-size.ts.
 *
 * Run: bun src/lib/tests/download-size.ts
 */

import {
  formatBytes,
  formatDownloadSize,
  retainDownloadSize,
  type DownloadSizeInfo,
} from "../download-size";

type TestProgress = DownloadSizeInfo & { stage: string; progress?: number };

const retain = (previous: TestProgress | null, next: TestProgress) =>
  retainDownloadSize(previous, next);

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

eq("formatBytes: 0", formatBytes(0), "0 B");
eq("formatBytes: 512", formatBytes(512), "512 B");
eq("formatBytes: 1023", formatBytes(1023), "1023 B");
eq("formatBytes: 1024", formatBytes(1024), "1.0 KB");
eq("formatBytes: 1536", formatBytes(1536), "1.5 KB");
eq("formatBytes: 12.3 MB", formatBytes(12.3 * 1024 * 1024), "12.3 MB");
eq("formatBytes: 45.6 MB", formatBytes(45.6 * 1024 * 1024), "45.6 MB");
eq("formatBytes: 2.5 GB", formatBytes(2.5 * 1024 * 1024 * 1024), "2.5 GB");
eq("formatBytes: undefined", formatBytes(undefined), undefined);
eq("formatBytes: NaN", formatBytes(Number.NaN), undefined);
eq("formatBytes: infinite", formatBytes(Number.POSITIVE_INFINITY), undefined);
eq("formatBytes: negative", formatBytes(-1), undefined);

eq(
  "formatDownloadSize: downloaded / total",
  formatDownloadSize({
    bytesDownloaded: 12.3 * 1024 * 1024,
    totalBytes: 45.6 * 1024 * 1024,
  }),
  "12.3 MB / 45.6 MB",
);
eq(
  "formatDownloadSize: downloaded only (HLS)",
  formatDownloadSize({ bytesDownloaded: 12.3 * 1024 * 1024 }),
  "12.3 MB",
);
eq(
  "formatDownloadSize: unknown total (-1)",
  formatDownloadSize({ bytesDownloaded: 1536, totalBytes: -1 }),
  "1.5 KB",
);
eq(
  "formatDownloadSize: total 0 is unknown",
  formatDownloadSize({ bytesDownloaded: 1536, totalBytes: 0 }),
  "1.5 KB",
);
eq(
  "formatDownloadSize: total only",
  formatDownloadSize({ totalBytes: 45.6 * 1024 * 1024 }),
  "合計 45.6 MB",
);
eq(
  "formatDownloadSize: zero downloaded is shown",
  formatDownloadSize({ bytesDownloaded: 0, totalBytes: 1024 }),
  "0 B / 1.0 KB",
);
eq("formatDownloadSize: null", formatDownloadSize(null), undefined);
eq("formatDownloadSize: empty", formatDownloadSize({}), undefined);
eq(
  "formatDownloadSize: NaN values hidden",
  formatDownloadSize({ bytesDownloaded: Number.NaN, totalBytes: Number.NaN }),
  undefined,
);
eq(
  "formatDownloadSize: negative downloaded hidden",
  formatDownloadSize({ bytesDownloaded: -5, totalBytes: 1024 }),
  "合計 1.0 KB",
);

// retainDownloadSize: ステージ遷移でサイズが省略されても直前の値を残す
eq(
  "retainDownloadSize: keeps bytes when saving stage omits them",
  retain(
    { stage: "downloading", bytesDownloaded: 1536, totalBytes: 4096 },
    { stage: "saving" },
  ),
  { stage: "saving", bytesDownloaded: 1536, totalBytes: 4096 },
);
eq(
  "retainDownloadSize: keeps bytes on completed",
  retain(
    { stage: "saving", bytesDownloaded: 1536, totalBytes: 4096 },
    { stage: "completed", progress: 1 },
  ),
  { stage: "completed", progress: 1, bytesDownloaded: 1536, totalBytes: 4096 },
);
eq(
  "retainDownloadSize: updates growing bytes",
  retain(
    { stage: "downloading", bytesDownloaded: 1024, totalBytes: 4096 },
    { stage: "downloading", bytesDownloaded: 2048, totalBytes: 4096 },
  ),
  { stage: "downloading", bytesDownloaded: 2048, totalBytes: 4096 },
);
eq(
  "retainDownloadSize: does not go backwards to 0",
  retain(
    { stage: "converting", bytesDownloaded: 2048 },
    { stage: "converting", bytesDownloaded: 0 },
  ),
  { stage: "converting", bytesDownloaded: 2048 },
);
eq(
  "retainDownloadSize: keeps 0 bytes at the start",
  retainDownloadSize(null, { stage: "downloading", bytesDownloaded: 0 }),
  { stage: "downloading", bytesDownloaded: 0 },
);
eq(
  "retainDownloadSize: drops unknown totalBytes (-1)",
  retain(
    { stage: "downloading", bytesDownloaded: 1024, totalBytes: 4096 },
    { stage: "downloading", bytesDownloaded: 2048, totalBytes: -1 },
  ),
  { stage: "downloading", bytesDownloaded: 2048, totalBytes: 4096 },
);
eq(
  "retainDownloadSize: HLS without total keeps bytes only",
  retain(
    { stage: "downloading", bytesDownloaded: 1024 },
    { stage: "converting", progress: 0.99 },
  ),
  { stage: "converting", progress: 0.99, bytesDownloaded: 1024 },
);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} download-size test(s) failed`);
}

console.log(`All ${passed} download-size checks passed`);
