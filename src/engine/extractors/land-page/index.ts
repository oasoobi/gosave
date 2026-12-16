import type { ScrapedItem } from "@/engine/types";
import type { createLandPageClient } from "@/engine/clients/land-page";

type LandPageClient = ReturnType<typeof createLandPageClient>;

export interface LandPageExtractOptions {
  pageSize?: number;
  maxPages?: number;
}

export async function extractLandPage(
  url: URL,
  client: LandPageClient,
  options: LandPageExtractOptions = {},
): Promise<ScrapedItem[]> {
  const match = url.pathname.match(/^\/([a-zA-Z0-9]+)\/?$/);

  if (!match) {
    throw new Error("Invalid Land Page URL");
  }

  const externalLinks = match[1];

  const response = await client.getInfo(externalLinks);
  const info = response.data.info;
  const netDiskInfo = info.netDiskInfo;

  // 開いたページ自体が単体ファイルの場合の、そのファイル
  const current: ScrapedItem | undefined = netDiskInfo.isFolder
    ? undefined
    : {
        id: netDiskInfo.guid ?? netDiskInfo.landingPage,
        title: netDiskInfo.name,
        pageUrl: url.toString(),
        mediaUrl:
          netDiskInfo.fileUrl ??
          netDiskInfo.originUrl ??
          undefined,
        image: netDiskInfo.coverImage ?? undefined,
      };

  // 所属フォルダ。個別動画URLでもフォルダURLでも extraInfo.externalLinks を使う
  const folderId = info.extraInfo.externalLinks;

  let files;

  try {
    const listing = await client.getAllFiles(folderId, {
      pageSize: options.pageSize,
      maxPages: options.maxPages,
    });
    files = listing.filter((item) => !item.isFolder);
  } catch (error) {
    // フォルダ一覧が取れなくても、開いた動画だけは返す
    if (current) return [current];
    throw error;
  }

  const items: ScrapedItem[] = files.map((item) => ({
    id: item.id,
    title: item.name,
    pageUrl: `${url.origin}/${item.landingPage}`,
    mediaUrl: item.m3u8Url ?? undefined,
    image: item.coverImage ?? undefined,
  }));

  if (!current) return items;

  // 一覧に開いた動画が含まれていない場合（maxPages で打ち切った場合など）は、先頭に足す
  const listed = files.some(
    (item) =>
      item.landingPage === netDiskInfo.landingPage ||
      item.landingPage === externalLinks,
  );

  return listed ? items : [current, ...items];
}
