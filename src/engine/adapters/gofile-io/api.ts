export interface GoFileItem {
  canAccess?: boolean;
  id: string;
  parentFolder?: string;
  type: "file" | "folder";
  name: string;
  createTime?: number;
  modTime?: number;
  code?: string;
  size?: number;
  downloadCount?: number;
  md5?: string;
  mimetype?: string;
  servers?: string[];
  serverSelected?: string;
  link?: string;
  thumbnail?: string;
  /** フォルダのみ。子フォルダの件数や中身（maxdepth 指定時） */
  childrenCount?: number;
  children?: Record<string, GoFileItem>;
  password?: boolean;
  passwordStatus?: string;
}

export interface GoFileResponse {
  status: string;
  data: {
    canAccess?: boolean;
    id: string;
    type: "file" | "folder";
    name: string;
    code: string;
    public?: boolean;
    password?: boolean;
    passwordStatus?: string;
    expire?: number;
    children?: Record<string, GoFileItem>;
  };
  metadata?: GoFileMetadata;
}

export type GoFileMetadata = {
  totalCount: number;
  totalPages: number;
  page: number;
  pageSize: number;
  hasNextPage: boolean;
};

interface GoFileAccountResponse {
  status: string;
  data: {
    token: string;
  };
}
