import { File, Paths } from "expo-file-system";

import {
  DEFAULT_SETTINGS,
  parseSettingsJson,
  type AppSettings,
} from "./app-settings-rules";

export type {
  AppSettings,
  SaveDestination,
} from "./app-settings-rules";
export {
  DEFAULT_SETTINGS,
  normalizeMaxConcurrentDownloads,
  parseSettings,
  parseSettingsJson,
} from "./app-settings-rules";

const settingsFile = new File(Paths.document, "settings.json");

/** 永続化した設定を読み込む。ファイル無し・破損・未知の値はデフォルトにフォールバックする。 */
export async function loadSettings(): Promise<AppSettings> {
  try {
    if (!settingsFile.exists) return { ...DEFAULT_SETTINGS };

    return parseSettingsJson(await settingsFile.text());
  } catch (error) {
    console.warn("設定の読み込みに失敗:", error);
    return { ...DEFAULT_SETTINGS };
  }
}

async function writeSettings(settings: AppSettings): Promise<void> {
  try {
    if (!settingsFile.exists) {
      settingsFile.create({ intermediates: true });
    }
    await settingsFile.write(JSON.stringify(settings));
  } catch (error) {
    console.error("設定の保存に失敗:", error);
  }
}

let writeQueue: Promise<void> = Promise.resolve();

/**
 * 設定を settings.json に書き込む。
 * 続けて設定が変更されても書き込みが衝突しないよう、直列化して順番に書き込む
 * （最後に呼んだ値が最後に書かれ、ファイルには最新値が残る）。
 */
export function persistSettings(settings: AppSettings): Promise<void> {
  const snapshot: AppSettings = { ...settings };

  const task = writeQueue.then(
    () => writeSettings(snapshot),
    () => writeSettings(snapshot),
  );

  writeQueue = task.catch(() => undefined);

  return task;
}
