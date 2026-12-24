import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { createVideoPlayer, type VideoPlayer } from "expo-video";

export type ThumbnailResult = {
  uri: string;
  width: number;
  height: number;
};

const MAX_CONCURRENT = 2;
const MAX_THUMBNAIL_SIZE = 600;
const GENERATION_TIMEOUT_MS = 15_000;

const cache = new Map<string, ThumbnailResult>();
const inFlight = new Map<string, Promise<ThumbnailResult | null>>();

type QueueTask = {
  uri: string;
  cancelled: boolean;
  resolve: (result: ThumbnailResult | null) => void;
};

const queue: QueueTask[] = [];
let activeCount = 0;

export function getCachedThumbnail(uri: string): ThumbnailResult | undefined {
  return cache.get(uri);
}

/**
 * インメモリのサムネイルキャッシュを空にする。
 * キャッシュディレクトリ内のサムネイルファイルを削除した後に呼ぶ。
 */
export function clearThumbnailMemoryCache(): void {
  cache.clear();
}

function waitForReady(player: VideoPlayer, timeoutMs: number): Promise<void> {
  if (player.status === "readyToPlay") return Promise.resolve();
  if (player.status === "error") {
    return Promise.reject(new Error("Video player failed to load"));
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sub.remove();
      reject(new Error("Thumbnail generation timed out"));
    }, timeoutMs);

    const sub = player.addListener("statusChange", ({ status, error }) => {
      if (status === "readyToPlay") {
        clearTimeout(timer);
        sub.remove();
        resolve();
      } else if (status === "error") {
        clearTimeout(timer);
        sub.remove();
        reject(new Error(error?.message ?? "Video player error"));
      }
    });
  });
}

async function generateOne(uri: string): Promise<ThumbnailResult | null> {
  let player: VideoPlayer | null = null;
  try {
    player = createVideoPlayer(uri);
    player.muted = true;
    player.volume = 0;
    player.loop = false;
    player.pause();

    await waitForReady(player, GENERATION_TIMEOUT_MS);

    const [thumb] = await player.generateThumbnailsAsync([1], {
      maxWidth: MAX_THUMBNAIL_SIZE,
      maxHeight: MAX_THUMBNAIL_SIZE,
    });
    if (!thumb) return null;

    const image = await ImageManipulator.manipulate(thumb).renderAsync();
    const file = await image.saveAsync({
      compress: 0.75,
      format: SaveFormat.JPEG,
    });

    const result: ThumbnailResult = {
      uri: file.uri,
      width: file.width,
      height: file.height,
    };
    cache.set(uri, result);
    return result;
  } catch (error) {
    console.warn("Thumbnail generation failed:", error);
    return null;
  } finally {
    if (player) {
      try {
        player.pause();
        player.release();
      } catch {
        // already released
      }
    }
  }
}

function drainQueue() {
  while (activeCount < MAX_CONCURRENT && queue.length > 0) {
    const task = queue.shift()!;
    if (task.cancelled) {
      task.resolve(null);
      continue;
    }

    const cached = cache.get(task.uri);
    if (cached) {
      task.resolve(cached);
      continue;
    }

    const existing = inFlight.get(task.uri);
    if (existing) {
      void existing.then(task.resolve);
      continue;
    }

    activeCount += 1;
    const promise = generateOne(task.uri).finally(() => {
      activeCount -= 1;
      inFlight.delete(task.uri);
      drainQueue();
    });

    inFlight.set(task.uri, promise);
    void promise.then(task.resolve);
  }
}

/**
 * 同時生成数を制限しつつ動画サムネイルを取得・キャッシュする。
 * スクロールアウト時に cancel() を呼ぶと、待機中のタスクを即座に破棄する。
 */
export function requestVideoThumbnail(uri: string): {
  promise: Promise<ThumbnailResult | null>;
  cancel: () => void;
} {
  const cached = cache.get(uri);
  if (cached) {
    return {
      promise: Promise.resolve(cached),
      cancel: () => {},
    };
  }

  const existing = inFlight.get(uri);
  if (existing) {
    return {
      promise: existing,
      cancel: () => {},
    };
  }

  let task: QueueTask | null = null;
  const promise = new Promise<ThumbnailResult | null>((resolve) => {
    task = { uri, cancelled: false, resolve };
    queue.push(task);
    drainQueue();
  });

  return {
    promise,
    cancel: () => {
      if (!task) return;
      task.cancelled = true;
      const idx = queue.indexOf(task);
      if (idx !== -1) {
        queue.splice(idx, 1);
        task.resolve(null);
      }
    },
  };
}
