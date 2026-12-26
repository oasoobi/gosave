import { z } from "zod";
import type { ScrapeDocument, ScrapedItem } from "@/engine/types";

/**
 * モバイル表示のときだけ出力される
 *   const clips=[["?asset=xxx",[n,n,n],"?asset=yyy"], ...];
 * を読み取る。
 * - [0]: 動画の ?asset=... （ページURLに付けるだけで動画URLになる）
 * - [1]: 用途不明のメタ情報（未使用）。以前は数値3つだったが、
 *   video.twlmg.jp は文字列配列を返すようになったため型を問わず許容する
 * - [2]: 全件共通の ?asset=...（サムネ/ポスター想定）
 * 動画タイトルはサイト側がJSでランダム生成しているため取得できない。
 */
const ClipsSchema = z.array(
  z.tuple([
    z.string(),
    z.unknown(),
    z.string().optional(),
  ])
);

export type ClipsPage = z.infer<typeof ClipsSchema>;

export function parseClips(html: string): ClipsPage {
  const match = html.match(/const\s+clips\s*=\s*(\[[\s\S]*?\])\s*;/);

  if (!match) {
    throw new Error(
      "clips not found (モバイルUA/幅で取得できているか確認)"
    );
  }

  return ClipsSchema.parse(JSON.parse(match[1]));
}

function withAsset(pageUrl: URL, query: string): string {
  const url = new URL(pageUrl.origin + pageUrl.pathname);
  url.search = query.startsWith("?") ? query : `?${query}`;
  return url.toString();
}

export function extractClipsPage(
  document: ScrapeDocument
): ScrapedItem[] {
  const pageUrl = new URL(document.url);
  const clips = parseClips(document.html);
  const base = document.title || pageUrl.hostname;

  return clips.map(([asset, , poster], index) => {
    const mediaUrl = withAsset(pageUrl, asset);

    return {
      id: new URLSearchParams(asset).get("asset") ?? asset,
      title: `${base} #${index + 1}`,
      pageUrl: pageUrl.toString(),
      mediaUrl,
      image: poster ? withAsset(pageUrl, poster) : undefined,
    };
  });
}
