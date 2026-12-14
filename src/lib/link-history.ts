import { File, Paths } from "expo-file-system";

const MAX_HISTORY = 30;
const file = new File(Paths.document, "link-history.json");

export async function loadHistory(): Promise<string[]> {
  try {
    if (!file.exists) return [];
    const parsed = JSON.parse(await file.text());
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

async function saveHistory(list: string[]) {
  try {
    if (!file.exists) file.create();
    file.write(JSON.stringify(list));
  } catch (e) {
    console.error("履歴の保存に失敗", e);
  }
}

/** 先頭に追加(重複は先頭へ移動)して新しい配列を返す */
export async function addHistory(prev: string[], url: string) {
  const next = [url, ...prev.filter((v) => v !== url)].slice(0, MAX_HISTORY);
  await saveHistory(next);
  return next;
}

export async function removeHistory(prev: string[], url: string) {
  const next = prev.filter((v) => v !== url);
  await saveHistory(next);
  return next;
}

export async function clearHistory() {
  await saveHistory([]);
  return [] as string[];
}
