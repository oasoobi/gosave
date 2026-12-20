import { useEffect, useState } from "react";

import { NoAdapterError } from "@/engine/errors";
import type { ScrapedItem, ScraperAdapter } from "@/engine/types";
import { chooseAdapter } from "@/lib/choose-adapter";
import {
  addHistory,
  clearHistory,
  loadHistory,
  removeHistory,
} from "@/lib/link-history";
import { engine } from "@/scraper";

export function useScrape() {
  const [items, setItems] = useState<ScrapedItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);

  useEffect(() => {
    loadHistory().then(setHistory);
  }, []);

  const scrape = async (url: string) => {
    if (!url || loading) return;

    setLoading(true);
    setError(null);
    setItems([]);

    try {
      let adapter: ScraperAdapter | undefined;
      let result;

      try {
        result = await engine.scrape(url);
      } catch (e) {
        if (!(e instanceof NoAdapterError)) throw e;

        const chosen = await chooseAdapter(e.hostname);
        if (!chosen) return; // キャンセル（finally で loading は戻る）

        adapter = chosen;
        result = await engine.scrape(url, { adapter });
      }

      setItems(result.items);

      if (result.items.length === 0) {
        setError("動画が見つかりませんでした");
      } else {
        // 手動選択で成功したアダプタは、アプリ起動中は使い回す
        if (adapter) engine.registerAdapter(adapter);
        // 成功したリンクだけ履歴に残す
        setHistory(await addHistory(history, url));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "取得に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  const removeHistoryItem = async (url: string) => {
    setHistory(await removeHistory(history, url));
  };

  const clearAllHistory = async () => {
    setHistory(await clearHistory());
  };

  return {
    items,
    loading,
    error,
    history,
    scrape,
    removeHistoryItem,
    clearAllHistory,
  };
}
