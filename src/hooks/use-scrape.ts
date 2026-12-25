import { useCallback, useEffect, useRef, useState } from "react";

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
  // 取得ごとの通し番号。reset で進めて、進行中の取得結果を破棄するために使う
  const requestIdRef = useRef(0);

  useEffect(() => {
    loadHistory().then(setHistory);
  }, []);

  const scrape = async (url: string) => {
    if (!url || loading) return;

    const requestId = ++requestIdRef.current;
    const isLatest = () => requestIdRef.current === requestId;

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
        if (!isLatest()) return;
        if (!chosen) return; // キャンセル（finally で loading は戻る）

        adapter = chosen;
        result = await engine.scrape(url, { adapter });
      }

      // reset 済みなら、遅れて届いた取得結果は一覧に戻さない
      if (!isLatest()) return;

      setItems(result.items);

      if (result.items.length === 0) {
        setError("動画が見つかりませんでした");
      } else {
        // 手動選択で成功したアダプタは、アプリ起動中は使い回す
        if (adapter) engine.registerAdapter(adapter);
        // 成功したリンクだけ履歴に残す（履歴はリセット対象外）
        setHistory(await addHistory(history, url));
      }
    } catch (e) {
      if (!isLatest()) return;
      setError(e instanceof Error ? e.message : "取得に失敗しました");
    } finally {
      if (isLatest()) setLoading(false);
    }
  };

  // 一覧・エラー・読み込み状態だけを初期化する（履歴は消さない）。
  // 進行中の取得は番号を進めて無効化し、あとから結果が届いても捨てる。
  const reset = useCallback(() => {
    requestIdRef.current += 1;
    setItems([]);
    setError(null);
    setLoading(false);
  }, []);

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
    reset,
    removeHistoryItem,
    clearAllHistory,
  };
}
