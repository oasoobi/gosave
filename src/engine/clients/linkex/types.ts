/** Linkex 非公式APIのレスポンス型（2026-12-26 時点の仕様書より） */

export interface LinkexEnvelope<T> {
  code: number;
  message?: string;
  data: T;
}

export interface LinkexPagination {
  page?: number;
  page_size?: number;
  total_count?: number;
  total_pages?: number;
  has_next?: boolean;
}

export interface LinkexContentItem {
  id: string;
  type: string; // "video" | "folder" など
  name: string;
  size?: number;
  cover?: string;
  created_at?: number;
  updated_at?: number;
  user_id?: string;
}

export interface LinkexContentData {
  parents?: { id?: string; name?: string }[];
  list: LinkexContentItem[];
  pagination?: LinkexPagination;
}

export type LinkexContentResponse = LinkexEnvelope<LinkexContentData>;

export interface LinkexFile {
  id: string;
  parent_id?: string;
  type?: string;
  name?: string;
  size?: number;
  hash?: { vgroup?: string };
  cover?: string;
  /** uid / ip / auth_key 付きの直リンク（期限・IP縛りあり） */
  url?: string;
  created_at?: number;
  updated_at?: number;
  user_id?: string;
}

export interface LinkexFileData {
  file: LinkexFile;
}

export type LinkexFileResponse = LinkexEnvelope<LinkexFileData>;
