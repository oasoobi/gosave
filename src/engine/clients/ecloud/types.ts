/**
 * Ecloud（rnzxsw.ecloud.website）の共有リンク API の型。
 *
 * 仕様は公開リポジトリ funchan666/Glamo（master）の
 * Glamo/Core/APIClient.swift・CloudDriveAPI.swift・DriveCollections.swift に合わせている。
 * レスポンスは { code, msg, data } のエンベロープ形式。
 */

export interface EcloudEnvelope<T> {
  code: number;
  msg?: string | null;
  data?: T | null;
}

export interface EcloudLoginData {
  userId?: string | number;
  accessToken?: string;
  refreshToken?: string;
  /** アクセストークンの有効期限（UNIX ミリ秒） */
  expiresTime?: number | string;
  domainId?: string | number | null;
  shortLink?: string | null;
}

/** info_by_links の data にそのまま並ぶ、緩い構造の共有リソース */
export type EcloudRawResource = Record<string, unknown>;

export interface EcloudLandingPageData {
  list?: EcloudRawResource[];
  total?: number | string | null;
}

/** パース済みの Ecloud 共有リソース（ファイルまたはフォルダ） */
export interface EcloudResource {
  /** 一覧・重複判定に使う ID（Glamo の DriveCollection.id 相当） */
  id: string;
  /** info_by_links の externalLinks に渡す共有コード（landingPage） */
  linkId?: string;
  title: string;
  isFolder: boolean;
  coverUrl?: string;
  mediaKind?: "video" | "image";
  /** 再生用の HLS マニフェスト URL（Glamo は m3u8Url を最優先で再生する） */
  m3u8Url?: string;
  /** ダウンロード用の直リンク URL */
  fileUrl?: string;
  originUrl?: string;
  previewUrl?: string;
  byteSize?: number;
  channelName?: string;
}
