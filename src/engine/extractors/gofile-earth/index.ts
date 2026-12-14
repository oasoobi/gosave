import type { ScrapeDocument, ScrapedItem } from "@/engine/types";

interface GofileEarthItem {
  filename: string;
  date: string;
  size: string;
  downloads: string;
  url: string;
  src: string;
  fakeDuration?: number;
}

interface GofileEarthConfig {
  hero: {
    top: string;
    image: string;
    bottom: string;
  };

  folder: {
    name: string;
    date: string;
    count: string;
  };

  videos: GofileEarthItem[];
  show_play: boolean;
}

const VIDEO_EXTENSIONS = /\.(mov|mp4|m4v|webm|mkv)$/i;

function isVideoSrc(src: string): boolean {
  // ?token=... や #... が付いていても拡張子で判定する
  const path = src.split(/[?#]/)[0];
  return VIDEO_EXTENSIONS.test(path);
}

export async function extractGofileEarth(
  document: ScrapeDocument,
  url: URL
): Promise<ScrapedItem[]> {
  const match = document.html.match(
    /const CFG\s*=\s*(\{[\s\S]*?\});/
  );

  if (!match) {
    throw new Error("GoFile Earth CFG not found");
  }

  const config = JSON.parse(
    match[1]
  ) as GofileEarthConfig;

  return config.videos
    .filter((item) => isVideoSrc(item.src))
    .map((item) => ({
      id: item.src,
      title: item.filename,
      pageUrl: url.href,
      mediaUrl: new URL(item.src, url.origin).href,
    }));
}
