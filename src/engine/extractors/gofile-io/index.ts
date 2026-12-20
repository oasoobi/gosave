import type { ScrapeDocument, ScrapedItem } from "@/engine/types";
import type { GoFileResponse, GoFileMetadata } from "@/engine/adapters/gofile-io/api";

const VIDEO_EXTENSIONS = /\.(mov|mp4|m4v|webm|mkv)$/i;

type GoFilePage = GoFileResponse & { metadata?: GoFileMetadata };

function isVideoSrc(src: string): boolean {
  // ?token=... や #... が付いていても拡張子で判定する
  const path = src.split(/[?#]/)[0];
  return VIDEO_EXTENSIONS.test(path);
}

export async function extractGoFile(
  document: ScrapeDocument,
): Promise<ScrapedItem[]> {
  const captured = document.responses ?? [];

  // ページごとに1件ずつ捕捉される想定。2xx を全部対象にする
  const okResponses = captured.filter(
    (r) => r.status >= 200 && r.status < 300,
  );

  if (okResponses.length === 0) {
    const status = captured[0]?.status;
    throw new Error(
      status
        ? `GoFile API error: ${status}`
        : "GoFile contents response not captured",
    );
  }

  const pages = okResponses.map((r) => JSON.parse(r.body) as GoFilePage);

  for (const page of pages) {
    if (page.status !== "ok") {
      throw new Error(`GoFile API error: ${page.status}`);
    }
  }

  // 取りこぼしチェック: 最後のページが hasNextPage: false になっているか
  const lastMeta = pages
    .map((p) => p.metadata)
    .filter((m): m is GoFileMetadata => !!m)
    .sort((a, b) => a.page - b.page)
    .at(-1);

  if (lastMeta?.hasNextPage) {
    throw new Error(
      `GoFile: ${lastMeta.page}/${lastMeta.totalPages} ページまでしか取得できていません`,
    );
  }

  const token = document.cookies?.accountToken;
  const mediaHeaders = token
    ? { Cookie: `accountToken=${token}` }
    : undefined;

  // ページ間の重複を id で除去しつつマージ
  const items = new Map<string, ScrapedItem>();

  for (const page of pages) {
    for (const item of Object.values(page.data.children)) {
      if (item.type !== "file" || !isVideoSrc(item.link)) continue;
      if (items.has(item.id)) continue;

      items.set(item.id, {
        id: item.id,
        title: item.name,
        pageUrl: `https://gofile.io/d/${item.code}`,
        mediaUrl: item.link,
        mediaHeaders,
        image: item.thumbnail,
      });
    }
  }

  return [...items.values()];
}
