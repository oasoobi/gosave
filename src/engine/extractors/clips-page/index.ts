import { z } from "zod";
import type { ScrapeDocument, ScrapedItem } from "@/engine/types";

/**
 * モバイル表示のときだけ出力される clips 配列を読み取る。
 *
 * 従来形式:
 *   const clips=[["?asset=xxx",[n,n,n],"?asset=yyy"], ...];
 * - [0]: 動画の ?asset=... （ページURLのクエリに付けると動画URLになる）
 * - [1]: 用途不明のメタ情報（未使用）。以前は数値3つだったが、
 *   video.twlmg.jp は ["–","–","–"] のような文字列配列を返すようになったため型を問わず許容する
 * - [2]: 全件共通の ?asset=...（サムネ/ポスター想定）
 *
 * 直URL形式（video.twlmg.jp の現在の出力）:
 *   const clips=[["https:\/\/pub-xxxx.r2.dev\/123.MOV",["–","–","–"],""], ...];
 * - [0]: R2 などの動画直URL（https://...）。ページURLには付けずそのまま使う
 * - [1]: 上と同じく文字列配列（未使用）
 * - [2]: ""（空文字）または直URL/相対指定のポスター。空文字なら画像なし
 *
 * 直URL形式では [0] のパス末尾のファイル名（URLデコード済み）をタイトルに使う。
 * 動画タイトルはサイト側がJSでランダム生成しているため、従来形式では取得できない。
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

const ABSOLUTE_HTTP_URL = /^https?:\/\//i;

function withAsset(pageUrl: URL, query: string): string {
  // 直URL（R2 等）はそのまま使う。パーセントエンコードを変えないよう再生成しない
  if (ABSOLUTE_HTTP_URL.test(query)) {
    return query;
  }

  const url = new URL(pageUrl.origin + pageUrl.pathname);
  url.search = query.startsWith("?") ? query : `?${query}`;
  return url.toString();
}

/**
 * 直URLのパス末尾からファイル名を取り出す（URLデコード済み）。
 * 末尾が "/" やファイル名が無い場合は undefined。壊れた % エンコードは生のまま返す。
 */
function filenameFromAbsoluteUrl(value: string): string | undefined {
  let pathname: string;

  try {
    pathname = new URL(value).pathname;
  } catch {
    return undefined;
  }

  if (pathname.endsWith("/")) return undefined;

  const segment = pathname.split("/").pop() ?? "";

  if (!segment) return undefined;

  try {
    return decodeURIComponent(segment) || undefined;
  } catch {
    return segment;
  }
}

function clipId(asset: string): string {
  if (ABSOLUTE_HTTP_URL.test(asset)) {
    // 直URLはそのまま一意なIDとして使う（URL内の ?asset= を拾わない）
    return asset;
  }

  return new URLSearchParams(asset).get("asset") ?? asset;
}

export function extractClipsPage(
  document: ScrapeDocument
): ScrapedItem[] {
  const pageUrl = new URL(document.url);
  const clips = parseClips(document.html);
  const base = document.title || pageUrl.hostname;

  return clips.map(([asset, , poster], index) => {
    const mediaUrl = withAsset(pageUrl, asset);
    const filename = ABSOLUTE_HTTP_URL.test(asset)
      ? filenameFromAbsoluteUrl(asset)
      : undefined;

    return {
      id: clipId(asset),
      title: filename ?? `${base} #${index + 1}`,
      pageUrl: pageUrl.toString(),
      mediaUrl,
      image: poster ? withAsset(pageUrl, poster) : undefined,
    };
  });
}
