import type { ScrapeDocument, ScrapedItem } from "@/engine/types";

interface GofileConfigMedia {
  type?: string;
  file?: string;
  thumbnail?: string;
  name?: string;
  size?: string;
  date?: string;
  external?: boolean;
}

interface GofileConfig {
  media?: GofileConfigMedia[];
  publicUrl?: string;
}

/**
 * CONFIG はネストしたオブジェクト・配列を含むため、単純な非貪欲正規表現では
 * JSON全体を取り出せない。文字列リテラル内の括弧を無視しながら対応する } を探す。
 */
function extractConfigObject(html: string): string {
  const declaration = /\b(?:const|let|var)\s+CONFIG\s*=\s*/.exec(html);

  if (!declaration || declaration.index === undefined) {
    throw new Error("Gofile CONFIG declaration not found");
  }

  const start = declaration.index + declaration[0].length;
  if (html[start] !== "{") {
    throw new Error("Gofile CONFIG is not an object literal");
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < html.length; i += 1) {
    const char = html[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return html.slice(start, i + 1);
      }
    }
  }

  throw new Error("Gofile CONFIG object is incomplete");
}

function parseConfig(html: string): GofileConfig {
  let value: unknown;

  try {
    value = JSON.parse(extractConfigObject(html));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`Gofile CONFIG JSON parse failed: ${error.message}`);
    }
    throw error;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Gofile CONFIG must be an object");
  }

  return value as GofileConfig;
}

function normalizeDate(value?: string): string | undefined {
  if (!value) return undefined;
  const match = value.match(/^(\d{4})\/(\d{2})\/(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : value;
}

export function extractGofileConfig(
  document: ScrapeDocument,
): ScrapedItem[] {
  const config = parseConfig(document.html);
  const media = config.media;

  if (!Array.isArray(media)) {
    throw new Error("Gofile CONFIG media array not found");
  }

  const pageUrl = config.publicUrl || document.url;

  return media.flatMap((entry, index) => {
    if (
      entry?.type !== "video" ||
      typeof entry.file !== "string" ||
      !entry.file
    ) {
      return [];
    }

    return [{
      id: entry.file,
      title: typeof entry.name === "string" && entry.name
        ? entry.name
        : `Video ${index + 1}`,
      pageUrl,
      mediaUrl: entry.file,
      image: typeof entry.thumbnail === "string"
        ? entry.thumbnail
        : undefined,
      publishedAt: normalizeDate(entry.date),
      description: typeof entry.size === "string"
        ? entry.size
        : undefined,
    }];
  });
}
