import React, { createContext, useContext, useState, useRef, useCallback, useEffect } from "react";
import { downloadMedia, DownloadProgress, DownloadHandle } from "@/engine/download";
import type { ScrapedItem } from "@/engine/types";

// キューの各アイテム型
import type { DownloadQuality } from "@/engine/download";
export type QueueItem = {
  id: string;
  item: ScrapedItem;
  quality?: DownloadQuality;
  status: "pending" | "downloading" | "completed" | "failed" | "cancelled" | "queued";
  progress: DownloadProgress | null;
  error?: string;
  handle?: DownloadHandle;
};

// Context型
export type DownloadQueueContextType = {
  queue: QueueItem[];
  addDownload: (item: ScrapedItem, quality?: DownloadQuality) => void;
  cancelDownload: (id: string) => void;
};

const DownloadQueueContext = createContext<DownloadQueueContextType | undefined>(undefined);

export const DownloadQueueProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const isProcessing = useRef(false);

  // キューに追加
  const addDownload = useCallback((item: ScrapedItem, quality?: DownloadQuality) => {
    setQueue(q => [
      ...q,
      {
        id: `${item.mediaUrl}_${Date.now()}`,
        item,
        quality,
        status: "pending",
        progress: null,
      }
    ]);
  }, []);

  // ダウンロード処理（直列実行）
  useEffect(() => {
    if (isProcessing.current) return;
    const next = queue.find(q => q.status === "pending");
    if (!next) return;

    isProcessing.current = true;
    setQueue(qs => qs.map(q =>
      q.id === next.id ? { ...q, status: "downloading" } : q
    ));

    const handle = downloadMedia(next.item, {
      onProgress: (progress) => {
        setQueue(qs => qs.map(q =>
          q.id === next.id ? { ...q, progress } : q
        ));
      }
    }, next.quality);

    setQueue(qs => qs.map(q =>
      q.id === next.id ? { ...q, handle } : q
    ));

    handle.promise
      .then(() => {
        setQueue(qs => qs.map(q =>
          q.id === next.id ? { ...q, status: "completed" } : q
        ));
      })
      .catch((err) => {
        setQueue(qs => qs.map(q =>
          q.id === next.id ? { ...q, status: err.name === "DownloadCancelledError" ? "cancelled" : "failed", error: err.message } : q
        ));
      })
      .finally(() => {
        isProcessing.current = false;
      });
  }, [queue]);

  // キャンセル
  const cancelDownload = useCallback((id: string) => {
    setQueue(qs => {
      const q = qs.find(q => q.id === id);
      if (q?.handle) q.handle.cancel();
      return qs.map(q =>
        q.id === id ? { ...q, status: "cancelled" } : q
      );
    });
  }, []);

  return (
    <DownloadQueueContext.Provider value={{ queue, addDownload, cancelDownload }}>
      {children}
    </DownloadQueueContext.Provider>
  );
};

export const useDownloadQueue = () => {
  const ctx = useContext(DownloadQueueContext);
  if (!ctx) throw new Error("useDownloadQueue must be used within DownloadQueueProvider");
  return ctx;
};
