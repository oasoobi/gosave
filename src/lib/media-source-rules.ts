import type { MediaSource, ScrapedItem } from "../engine/types";

/**
 * 遅延解決（mediaSource）まわりの純粋な判定関数。
 * 画面・キュー・一括ダウンロード/共有のどこでも同じ判定を使うため1か所にまとめる。
 */

/** mediaSource が解決に使える形（provider と必須項目がそろっている）か */
export function isUsableMediaSource(
  source: unknown,
): source is MediaSource {
  if (!source || typeof source !== "object") return false;

  const candidate = source as {
    provider?: unknown;
    shareToken?: unknown;
    fileId?: unknown;
    linkId?: unknown;
  };

  if (candidate.provider === "linkex") {
    return (
      typeof candidate.shareToken === "string" &&
      candidate.shareToken.trim().length > 0 &&
      typeof candidate.fileId === "string" &&
      candidate.fileId.trim().length > 0
    );
  }

  if (candidate.provider === "ecloud") {
    return (
      typeof candidate.linkId === "string" &&
      candidate.linkId.trim().length > 0
    );
  }

  return false;
}

/** そのまま再生・ダウンロードに使える直リンクURL（mediaUrl）があるか */
export function hasDirectMediaUrl(
  item: Pick<ScrapedItem, "mediaUrl">,
): boolean {
  return (
    typeof item.mediaUrl === "string" && item.mediaUrl.trim().length > 0
  );
}

/**
 * 再生・ダウンロードできる見込みがあるか。
 * mediaUrl が空でも、mediaSource（Linkex の参照情報）を持っていれば対象にする。
 */
export function hasResolvableMedia(
  item: Pick<ScrapedItem, "mediaUrl" | "mediaSource">,
): boolean {
  return hasDirectMediaUrl(item) || isUsableMediaSource(item.mediaSource);
}

/** mediaSource を一意に表すキー（キューID・重複判定用。URLは含まない） */
export function getMediaSourceKey(source: MediaSource): string {
  if (source.provider === "ecloud") {
    return `ecloud:${source.linkId.trim()}`;
  }

  return `linkex:${source.shareToken.trim()}:${source.fileId.trim()}`;
}

/**
 * メディアの同一性を表す安定キー。
 * - mediaSource があれば参照情報のキー（毎回直リンクを解決するため URL より優先）
 * - なければ mediaUrl
 * - どちらもなければ null
 */
export function getMediaIdentity(
  item: Pick<ScrapedItem, "mediaUrl" | "mediaSource">,
): string | null {
  if (isUsableMediaSource(item.mediaSource)) {
    return getMediaSourceKey(item.mediaSource);
  }

  const url = item.mediaUrl?.trim();
  return url ? url : null;
}

/** プレイヤーの再生エントリを一意に表すキー（id + メディアの同一性） */
export function getPlaybackItemKey(
  item: Pick<ScrapedItem, "id" | "mediaUrl" | "mediaSource">,
): string {
  return `${item.id}:${getMediaIdentity(item) ?? ""}`;
}

/** 端末内のローカル動画（file://）か。mediaUrl が無くても落ちない */
export function isLocalMediaUrl(
  mediaUrl: string | undefined | null,
): boolean {
  return typeof mediaUrl === "string" && /^file:\/\//i.test(mediaUrl);
}
