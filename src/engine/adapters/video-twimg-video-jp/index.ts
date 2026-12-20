import { extractGofileConfig } from "@/engine/extractors/gofile-config";
import type { ScraperAdapter } from "@/engine/types";

export const videoTwimgVideoJpAdapter: ScraperAdapter = {
  hostname: "video.twimg-video.jp",
  name: "video-twimg-video-jp",
  mode: "fetch",

  matches: (url: URL) =>
    url.hostname === "video.twimg-video.jp" ||
    url.hostname === "www.video.twimg-video.jp",

  resolveDownloadUrl: (destination: string) => destination,

  extract: async (document) => extractGofileConfig(document),
};
