import type { ScrapeDocument, ScrapedItem } from "@/engine/types";

/**
 * 一覧が .fm-row 単位で並ぶ形式を読み取る。
 * - 行の onclick に /go/<トークン> がある。/go/ はHTTPリダイレクトで動画URLへ飛ぶ
 *   （例: /lp/cdn.videy.co/xxxx.mp4）ので、mediaUrl には /go/ のURLをそのまま入れ、
 *   再生・保存側がリダイレクトを追って解決する
 * - ファイル名は font-weight:500 の <p>、日付とサイズは隣の <span>、
 *   サムネは img.file-thumb から取る
 * - トークンは <base64url>.<署名> で、署名は自分では作れないため中身は解析しない
 */

export interface FmRow {
  /** /go/ の後ろのトークン（<base64url>.<署名>） */
  token: string;
  title: string;
  /** YYYY-MM-DD */
  date?: string;
  /** 例: 1.7GB（表示のまま） */
  size?: string;
  thumbnail?: string;
}

const ROW_START = /<div[^>]*class="[^"]*\bfm-row\b[^"]*"[^>]*>/g;

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseRow(chunk: string): FmRow | undefined {
  const token = chunk.match(
    /\/go\/([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/
  )?.[1];

  if (!token) return undefined;

  const titleHtml = chunk.match(
    /<p[^>]*font-weight:\s*500[^>]*>([\s\S]*?)<\/p>/
  )?.[1];

  const title = titleHtml
    ? decodeEntities(titleHtml.replace(/<[^>]*>/g, "").trim())
    : "";

  const dateMatch = chunk.match(/(\d{4})\/(\d{2})\/(\d{2})/);

  const size = chunk.match(
    /<span[^>]*>\s*(\d+(?:\.\d+)?\s*(?:B|KB|MB|GB|TB))\s*<\/span>/i
  )?.[1];

  const imgTag = chunk.match(/<img[^>]*\bfile-thumb\b[^>]*>/)?.[0];
  const thumbnail = imgTag?.match(/\bsrc="([^"]+)"/)?.[1];

  return {
    token,
    title: title || token,
    date: dateMatch
      ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`
      : undefined,
    size,
    thumbnail,
  };
}

export function parseFmRows(html: string): FmRow[] {
  const starts = [...html.matchAll(ROW_START)].map(
    (match) => match.index ?? 0
  );

  if (starts.length === 0) {
    throw new Error(
      "fm-row not found (JSで描画されるページの場合は webview 方式が必要)"
    );
  }

  return starts.flatMap((start, index) => {
    const chunk = html.slice(start, starts[index + 1] ?? html.length);
    const row = parseRow(chunk);

    return row ? [row] : [];
  });
}

export function extractFmPage(
  document: ScrapeDocument
): ScrapedItem[] {
  const pageUrl = new URL(document.url);

  return parseFmRows(document.html).map((row) => {
    const goUrl = new URL(`/go/${row.token}`, pageUrl).toString();

    return {
      id: row.token,
      title: row.title,
      pageUrl: goUrl,
      mediaUrl: goUrl,
      image: row.thumbnail
        ? new URL(row.thumbnail, pageUrl).toString()
        : undefined,
      publishedAt: row.date,
      description: row.size,
    };
  });
}
