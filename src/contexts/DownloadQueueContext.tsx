import React, { createContext, useContext, useState, useRef, useCallback, useEffect } from "react";
import { downloadMedia, DownloadProgress, DownloadHandle } from "@/engine/download";
import type { ScrapedItem } from "@/engine/types";
import { retainDownloadSize } from "@/lib/download-size";
import { useSettings } from "@/contexts/SettingsContext";
import type { SaveDestination } from "@/lib/app-settings-rules";

// キューの各アイテム型
import type { DownloadQuality } from "@/engine/download";
export type QueueItem = {
  id: string;
  item: ScrapedItem;
  quality?: DownloadQuality;
  /** キューに投入した時点の保存先（DL 中に設定が変わっても投入時の保存先で完結させる） */
  destination: SaveDestination;
  /** 保存が完了した保存先 */
  savedTo?: SaveDestination;
  status: "downloading" | "completed" | "failed" | "cancelled" | "queued";
  progress: DownloadProgress | null;
  error?: string;
  handle?: DownloadHandle;
};

// Context型
export type DownloadQueueContextType = {
  queue: QueueItem[];
  addDownload: (item: ScrapedItem, quality?: DownloadQuality) => void;
  cancelDownload: (id: string) => void;
  maxConcurrentDownloads: number;
  setMaxConcurrentDownloads: (n: number) => void;
};

const DownloadQueueContext = createContext<DownloadQueueContextType | undefined>(undefined);

export const DownloadQueueProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  // 同時ダウンロード数・保存先は設定として永続化する（SettingsContext）。
  const { maxConcurrentDownloads, setMaxConcurrentDownloads, saveDestination } = useSettings();

  // キューに追加（保存先はこの時点の設定をスナップショットする）
  const addDownload = useCallback((item: ScrapedItem, quality?: DownloadQuality) => {
    setQueue(q => [
      ...q,
      {
        id: `${item.mediaUrl}_${Date.now()}`,
        item,
        quality,
        destination: saveDestination,
        status: "queued",
        progress: null,
      }
    ]);
  }, [saveDestination]);

  // ダウンロード処理（最大maxConcurrentDownloads件まで並列実行）
  useEffect(() => {
    const downloadingCount = queue.filter(q => q.status === "downloading").length;
    const availableSlots = maxConcurrentDownloads - downloadingCount;
    if (availableSlots <= 0) return;

    const nextPendings = queue.filter(q => q.status === "queued").slice(0, availableSlots);
    if (nextPendings.length === 0) return;

    nextPendings.forEach(next => {
      setQueue(qs => qs.map(q =>
        q.id === next.id ? { ...q, status: "downloading" } : q
      ));

      const handle = downloadMedia(next.item, {
        onProgress: (progress) => {
          setQueue(qs => qs.map(q =>
            q.id === next.id ? { ...q, progress: retainDownloadSize(q.progress, progress) } : q
          ));
        }
      }, next.quality, next.destination);

      setQueue(qs => qs.map(q =>
        q.id === next.id ? { ...q, handle } : q
      ));

      handle.promise
        .then((saved) => {
          setQueue(qs => qs.map(q =>
            q.id === next.id ? { ...q, status: "completed", savedTo: saved.destination } : q
          ));
        })
        .catch((err) => {
          setQueue(qs => qs.map(q =>
            q.id === next.id ? { ...q, status: err?.name === "DownloadCancelledError" ? "cancelled" : "failed", error: err?.message } : q
          ));
        });
    });
  }, [queue, maxConcurrentDownloads]);

  // キャンセル
  const cancelDownload = useCallback((id: string) => {
    const target = queue.find(q => q.id === id);
    if (!target) return;
    // 進行中（downloading / queued）の項目だけキャンセルできる
    if (target.status !== "downloading" && target.status !== "queued") return;
    // 保存先への書き込みは中断できないため、保存中のキャンセルは受け付けない
    if (target.status === "downloading" && target.progress?.stage === "saving") return;

    target.handle?.cancel();

    setQueue(qs =>
      qs.map(q => {
        if (q.id !== id) return q;
        if (q.status !== "downloading" && q.status !== "queued") return q;
        return { ...q, status: "cancelled" };
      })
    );
  }, [queue]);

  return (
    <DownloadQueueContext.Provider value={{ queue, addDownload, cancelDownload, maxConcurrentDownloads, setMaxConcurrentDownloads }}>
      {children}
    </DownloadQueueContext.Provider>
  );
};

export const useDownloadQueue = () => {
  const ctx = useContext(DownloadQueueContext);
  if (!ctx) throw new Error("useDownloadQueue must be used within DownloadQueueProvider");
  return ctx;
};
