import { z } from "zod";

export const SAVE_DESTINATIONS = ["app-library", "photos"] as const;

export const SaveDestinationSchema = z.enum(SAVE_DESTINATIONS);

export type SaveDestination = z.infer<typeof SaveDestinationSchema>;

export const DEFAULT_SAVE_DESTINATION: SaveDestination = "app-library";
export const DEFAULT_MAX_CONCURRENT_DOWNLOADS = 2;
export const MIN_CONCURRENT_DOWNLOADS = 1;
export const MAX_CONCURRENT_DOWNLOADS = 5;

export type AppSettings = {
  saveDestination: SaveDestination;
  maxConcurrentDownloads: number;
};

export const DEFAULT_SETTINGS: AppSettings = {
  saveDestination: DEFAULT_SAVE_DESTINATION,
  maxConcurrentDownloads: DEFAULT_MAX_CONCURRENT_DOWNLOADS,
};

/**
 * settings.json の検証スキーマ。
 * 個々の値が未知・範囲外ならその項目だけデフォルトに落とし、
 * オブジェクトでない JSON などは呼び出し側で DEFAULT_SETTINGS にフォールバックする。
 */
export const AppSettingsSchema = z.object({
  saveDestination: SaveDestinationSchema.catch(DEFAULT_SAVE_DESTINATION),
  maxConcurrentDownloads: z
    .number()
    .int()
    .min(MIN_CONCURRENT_DOWNLOADS)
    .max(MAX_CONCURRENT_DOWNLOADS)
    .catch(DEFAULT_MAX_CONCURRENT_DOWNLOADS),
});

function cloneDefaults(): AppSettings {
  return { ...DEFAULT_SETTINGS };
}

/** 読み込んだ JSON の値を AppSettings に正規化する（不正ならデフォルト）。 */
export function parseSettings(raw: unknown): AppSettings {
  const parsed = AppSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : cloneDefaults();
}

/** settings.json の生テキストを AppSettings に正規化する（空・壊れた JSON ならデフォルト）。 */
export function parseSettingsJson(text: string | null | undefined): AppSettings {
  if (typeof text !== "string" || text.trim().length === 0) {
    return cloneDefaults();
  }

  try {
    return parseSettings(JSON.parse(text));
  } catch {
    return cloneDefaults();
  }
}

export function isSaveDestination(value: unknown): value is SaveDestination {
  return SaveDestinationSchema.safeParse(value).success;
}

/** 同時ダウンロード数を 1〜5 の整数に丸める（不正値はデフォルト）。 */
export function normalizeMaxConcurrentDownloads(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MAX_CONCURRENT_DOWNLOADS;
  }

  return Math.min(
    MAX_CONCURRENT_DOWNLOADS,
    Math.max(MIN_CONCURRENT_DOWNLOADS, Math.trunc(value)),
  );
}
