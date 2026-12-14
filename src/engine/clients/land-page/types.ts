export interface LandPageNetDiskInfo {
  name: string;
  isFolder: boolean;
  length: string;
  fileSize: number;
  mimeType: string | null;
  landingPage: string;
  childrenFileNum: number | null;
  totalFileNum: number | null;
  clickCount: number | null;
  coverImage: string | null;
  fileUrl: string | null;
  originUrl: string | null;
  directoryPath: string | null;
  guid: string | null;
  previewUrl: string | null;

  remoteDetailUrl?: string | null;
  tmdbId?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;

  isRemote: boolean;
  isRemoteDownload: boolean;
  createTime: number;
}

export interface LandPageInfoResponse {
  code: number;
  data: {
    rules?: {
      adExpirationTime?: string;
      channelId?: string;
      status?: string;
    };

    shortLink?: string | null;

    info: {
      netDiskInfo: LandPageNetDiskInfo;
      folderName: string;

      advertisementInfo?: {
        externalLinks?: string;
        coverImage?: string | null;
        clickCount?: number;
        path?: string | null;
        hasHotFolderTemplateName?: string | null;
        password?: string | null;
        expireTime?: string | null;
        restDay?: string;
      };

      extraInfo: {
        externalLinks: string;
        channelName?: string;
        description?: string;
        sortOrder?: string;
        folderTemplateCode?: string;
        avatar?: string | null;
        clickCount?: number;
        videoFileCount?: number;
      };
    };
  };
  msg: string;
}

export interface LandPageListItem {
  id: string;
  name: string;
  isFolder: boolean;
  length: string;
  fileSize: number;
  landingPage: string;
  clickCount?: number;
  coverImage: string | null;
  childrenFileNum?: number | null;
  createTime: number;
  previewUrl: string | null;
  m3u8Url?: string | null;
}

export interface LandPageListResponse {
  code: number;
  data: {
    list: LandPageListItem[];
    total: number;
  };
  msg: string;
}
