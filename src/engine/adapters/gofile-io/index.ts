import { extractGoFile } from "@/engine/extractors/gofile-io";
import type { ScraperAdapter } from "@/engine/types";

export const gofileIoAdapter: ScraperAdapter = {
  hostname: "gofile.io",
  name: "gofile",
  mode: "webview",
  webview: {
    waitForResponse: "api.gofile.io/contents/",
  },

  matches: (url: URL) =>
    url.hostname === "gofile.io" &&
    /^\/d\/[a-zA-Z0-9]+\/?$/.test(url.pathname),

  resolveDownloadUrl: (destination: string) => destination,

  extract: async (document) => extractGoFile(document),
};
