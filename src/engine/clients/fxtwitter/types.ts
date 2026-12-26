/**
 * FxEmbed API v2（GET https://api.fxtwitter.com/2/status/<id>）のレスポンス型。
 * 実際に使う項目だけを定義し、未知の項目は無視する。
 */

export interface FxTwitterFormat {
  url?: string;
  /** "mp4" | "m3u8" | "webm" など */
  container?: string;
  codec?: string;
  bitrate?: number;
  width?: number;
  height?: number;
  size?: number;
}

export interface FxTwitterMedia {
  id?: string;
  url?: string;
  thumbnail_url?: string;
  duration?: number;
  width?: number;
  height?: number;
  format?: string;
  /** "video" | "gif" | "photo" など */
  type?: string;
  formats?: FxTwitterFormat[];
}

export interface FxTwitterAuthor {
  screen_name?: string;
  name?: string;
}

export interface FxTwitterMediaContainer {
  all?: FxTwitterMedia[];
  videos?: FxTwitterMedia[];
  photos?: FxTwitterMedia[];
}

export interface FxTwitterStatus {
  /** "status" | "tombstone" など。tombstone は削除・非公開・取得不可 */
  type?: string;
  id?: string;
  url?: string;
  text?: string;
  author?: FxTwitterAuthor;
  created_at?: string;
  created_timestamp?: number;
  media?: FxTwitterMediaContainer;
  /** 引用ポスト。最小構成では使わない */
  quote?: unknown;
}

export interface FxTwitterStatusResponse {
  code?: number;
  message?: string;
  status?: FxTwitterStatus | null;
}
