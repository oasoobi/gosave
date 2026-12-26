import { extractGoFile } from "@/engine/extractors/gofile-io";
import type { ScraperAdapter } from "@/engine/types";

export const gofileIoAdapter: ScraperAdapter = {
  hostname: "gofile.io",
  name: "gofile",
  mode: "webview",
  webview: {
    waitForResponse: "api.gofile.io/contents/",
    // サブフォルダを順に辿るため、通常より長めに待つ（無通信で止まった場合のみタイムアウト）
    timeoutMs: 60000,
  },

  matches: (url: URL) =>
    url.hostname === "gofile.io" &&
    /^\/d\/[a-zA-Z0-9]+\/?$/.test(url.pathname),

  resolveDownloadUrl: (destination: string) => destination,

  extract: async (document) => extractGoFile(document),
};
