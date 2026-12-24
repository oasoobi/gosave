/**
 * Verification script for src/lib/app-settings-rules.ts.
 *
 * Run: bun src/lib/tests/app-settings.ts
 */

import {
  DEFAULT_SETTINGS,
  normalizeMaxConcurrentDownloads,
  parseSettings,
  parseSettingsJson,
  SaveDestinationSchema,
} from "../app-settings-rules";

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

// parseSettings: 不正・欠損はデフォルトへフォールバック
eq("parseSettings: null", parseSettings(null), DEFAULT_SETTINGS);
eq("parseSettings: undefined", parseSettings(undefined), DEFAULT_SETTINGS);
eq("parseSettings: array", parseSettings([]), DEFAULT_SETTINGS);
eq("parseSettings: string", parseSettings("app-library"), DEFAULT_SETTINGS);
eq("parseSettings: number", parseSettings(42), DEFAULT_SETTINGS);
eq("parseSettings: empty object", parseSettings({}), DEFAULT_SETTINGS);

// parseSettings: 正常値
eq(
  "parseSettings: app-library + 1",
  parseSettings({ saveDestination: "app-library", maxConcurrentDownloads: 1 }),
  { saveDestination: "app-library", maxConcurrentDownloads: 1 },
);
eq(
  "parseSettings: photos + 5",
  parseSettings({ saveDestination: "photos", maxConcurrentDownloads: 5 }),
  { saveDestination: "photos", maxConcurrentDownloads: 5 },
);

// parseSettings: 未知の値・範囲外はその項目だけデフォルト
eq(
  "parseSettings: unknown destination falls back, keeps valid concurrency",
  parseSettings({ saveDestination: "cloud", maxConcurrentDownloads: 4 }),
  { saveDestination: "app-library", maxConcurrentDownloads: 4 },
);
eq(
  "parseSettings: missing destination falls back to app-library",
  parseSettings({ maxConcurrentDownloads: 3 }),
  { saveDestination: "app-library", maxConcurrentDownloads: 3 },
);
eq(
  "parseSettings: concurrency 0 falls back to 2",
  parseSettings({ saveDestination: "photos", maxConcurrentDownloads: 0 }),
  { saveDestination: "photos", maxConcurrentDownloads: 2 },
);
eq(
  "parseSettings: concurrency 6 falls back to 2",
  parseSettings({ saveDestination: "photos", maxConcurrentDownloads: 6 }),
  { saveDestination: "photos", maxConcurrentDownloads: 2 },
);
eq(
  "parseSettings: negative concurrency falls back to 2",
  parseSettings({ saveDestination: "photos", maxConcurrentDownloads: -1 }),
  { saveDestination: "photos", maxConcurrentDownloads: 2 },
);
eq(
  "parseSettings: non-integer concurrency falls back to 2",
  parseSettings({ saveDestination: "photos", maxConcurrentDownloads: 2.5 }),
  { saveDestination: "photos", maxConcurrentDownloads: 2 },
);
eq(
  "parseSettings: string concurrency falls back to 2",
  parseSettings({ saveDestination: "photos", maxConcurrentDownloads: "3" }),
  { saveDestination: "photos", maxConcurrentDownloads: 2 },
);
eq(
  "parseSettings: unknown extra keys are stripped",
  parseSettings({ saveDestination: "photos", maxConcurrentDownloads: 2, foo: "bar" }),
  { saveDestination: "photos", maxConcurrentDownloads: 2 },
);

// 呼び出しごとに独立したオブジェクトを返す（DEFAULT_SETTINGS を汚さない）
const first = parseSettings(null);
first.saveDestination = "photos";
eq(
  "parseSettings: defaults are not shared between calls",
  parseSettings(null),
  DEFAULT_SETTINGS,
);

// parseSettingsJson
eq("parseSettingsJson: null", parseSettingsJson(null), DEFAULT_SETTINGS);
eq("parseSettingsJson: empty", parseSettingsJson(""), DEFAULT_SETTINGS);
eq("parseSettingsJson: whitespace", parseSettingsJson("   \n"), DEFAULT_SETTINGS);
eq("parseSettingsJson: broken json", parseSettingsJson("{not json"), DEFAULT_SETTINGS);
eq("parseSettingsJson: json null", parseSettingsJson("null"), DEFAULT_SETTINGS);
eq("parseSettingsJson: json array", parseSettingsJson("[]"), DEFAULT_SETTINGS);
eq(
  "parseSettingsJson: valid json",
  parseSettingsJson('{"saveDestination":"photos","maxConcurrentDownloads":4}'),
  { saveDestination: "photos", maxConcurrentDownloads: 4 },
);
eq(
  "parseSettingsJson: partially invalid json",
  parseSettingsJson('{"saveDestination":"unknown","maxConcurrentDownloads":99}'),
  DEFAULT_SETTINGS,
);

// SaveDestinationSchema
eq("SaveDestinationSchema: app-library", SaveDestinationSchema.safeParse("app-library").success, true);
eq("SaveDestinationSchema: photos", SaveDestinationSchema.safeParse("photos").success, true);
eq("SaveDestinationSchema: cloud rejected", SaveDestinationSchema.safeParse("cloud").success, false);

// normalizeMaxConcurrentDownloads
eq("normalize: 1", normalizeMaxConcurrentDownloads(1), 1);
eq("normalize: 5", normalizeMaxConcurrentDownloads(5), 5);
eq("normalize: 0 clamps to 1", normalizeMaxConcurrentDownloads(0), 1);
eq("normalize: -3 clamps to 1", normalizeMaxConcurrentDownloads(-3), 1);
eq("normalize: 9 clamps to 5", normalizeMaxConcurrentDownloads(9), 5);
eq("normalize: 2.9 truncates to 2", normalizeMaxConcurrentDownloads(2.9), 2);
eq("normalize: NaN falls back to 2", normalizeMaxConcurrentDownloads(Number.NaN), 2);
eq("normalize: Infinity falls back to 2", normalizeMaxConcurrentDownloads(Infinity), 2);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} app-settings test(s) failed`);
}

console.log(`All ${passed} app-settings checks passed`);
