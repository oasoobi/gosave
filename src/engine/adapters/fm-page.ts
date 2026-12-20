import { extractFmPage } from "@/engine/extractors/fm-page";
import type { ScraperAdapter } from "@/engine/types";

export interface FmPageAdapterConfig {
  hostname: string;
  name: string;
}

export function createFmPageAdapter(
  config: FmPageAdapterConfig
): ScraperAdapter {
  const { hostname, name } = config;

  return {
    hostname,
    name,
    mode: "fetch",

    matches: (url: URL) =>
      url.hostname === hostname ||
      url.hostname === `www.${hostname}`,

    resolveDownloadUrl: (destination: string) => destination,

    // 一覧の各行の /go/ を解決して mediaUrl に入れる。解決に失敗した行は /go/ のまま返す
    extract: async (document) => {
      const items = extractFmPage(document);

      return mapWithLimit(items, RESOLVE_CONCURRENCY, async (item) => {
        if (!item.mediaUrl) return item;

        try {
          return {
            ...item,
            mediaUrl: await resolveFmMediaUrl(item.mediaUrl),
          };
        } catch {
          return item;
        }
      });
    },
  };
}

/** 一覧取得時に /go/ を同時に解決する件数 */
const RESOLVE_CONCURRENCY = 5;

async function mapWithLimit<T, R>(
  values: T[],
  limit: number,
  task: (value: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(values.length);
  let next = 0;

  const workers = Array.from(
    { length: Math.min(limit, values.length) },
    async () => {
      while (next < values.length) {
        const index = next++;
        results[index] = await task(values[index]);
      }
    }
  );

  await Promise.all(workers);

  return results;
}

/** 動画の実URLを取り出す。<host>/lp/cdn.videy.co/xxx.mp4 の形なら /lp/ より後ろを https:// 付きで返す */
function pickMediaUrl(url: string): string {
  const lp = url.match(/\/lp\/(.+)$/);
  return lp ? `https://${lp[1]}` : url;
}

/**
 * /go/<トークン> を動画の実URLに解決する。
 * 1. リダイレクトが追われた場合は、最終URL（response.url）から取る
 * 2. 追われなかった場合は、リダイレクトページのHTML
 *    （<a href="https://<host>/lp/cdn.videy.co/xxx.mp4">）から取る
 * - Range: bytes=0-0 を付けて、リダイレクトが追われても本体を全部は読まない
 * - 動画IDが変わる・トークンが期限切れになる可能性があるため、再生・保存で失敗したら再度呼ぶ
 */
export async function resolveFmMediaUrl(
  goUrl: string,
  timeout = 15000
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(goUrl, {
      method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0",
        Range: "bytes=0-0",
      },
      signal: controller.signal,
    });

    // 1. リダイレクトが追われた
    if (response.url && response.url !== goUrl) {
      return pickMediaUrl(response.url);
    }

    // 2. 追われなかった: リダイレクトページのHTMLからリンクを取る
    const html = await response.text();
    const href = html.match(/<a[^>]*\shref="([^"]+)"/i)?.[1];

    if (!href) {
      throw new Error("redirect target not found (期限切れの可能性)");
    }

    return pickMediaUrl(href.replace(/&amp;/g, "&"));
  } finally {
    clearTimeout(timer);
  }
}
