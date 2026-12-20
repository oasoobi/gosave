import type { ScrapeDocument, ScrapedItem } from "@/engine/types";
import type { GoFileResponse } from "@/engine/adapters/gofile-io/api";

const VIDEO_EXTENSIONS = /\.(mov|mp4|m4v|webm|mkv)$/i;

function isVideoSrc(src: string): boolean {
  // ?token=... や #... が付いていても拡張子で判定する
  const path = src.split(/[?#]/)[0];
  return VIDEO_EXTENSIONS.test(path);
}

export async function extractGoFile(
  document: ScrapeDocument,
): Promise<ScrapedItem[]> {
  const captured = document.responses ?? [];

  const ok = captured.find(
    (r) => r.status >= 200 && r.status < 300,
  );

  if (!ok) {
    const status = captured[0]?.status;
    throw new Error(
      status
        ? `GoFile API error: ${status}`
        : "GoFile contents response not captured",
    );
  }

  const json = JSON.parse(ok.body) as GoFileResponse;

  if (json.status !== "ok") {
    throw new Error(`GoFile API error: ${json.status}`);
  }

  const token = document.cookies?.accountToken;
  const mediaHeaders = token
    ? { Cookie: `accountToken=${token}` }
    : undefined;

  return Object.values(json.data.children)
    .filter((item) => item.type === "file"　&& isVideoSrc(item.link))
    .map((item) => ({
      id: item.id,
      title: item.name,
      pageUrl: `https://gofile.io/d/${item.code}`,
      mediaUrl: item.link,
      mediaHeaders,
      image: item.thumbnail,
    }));
}
