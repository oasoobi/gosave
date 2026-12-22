/**
 * HLS (m3u8) playlist parsing and download-plan resolution.
 *
 * Pure TypeScript only: this module has no React Native / Expo imports so it
 * can be type-checked and unit-tested outside the app runtime.
 */

export interface HlsVariant {
  url: string;
  bandwidth: number;
  width: number;
  height: number;
}

export interface ParsedHlsMediaPlaylist {
  valid: boolean;
  segments: string[];
  mapUrl?: string;
  hasEndList: boolean;
  hasEncryption: boolean;
  hasByteRange: boolean;
  hasMapByteRange: boolean;
  hasGap: boolean;
}

export interface HlsDownloadPlan {
  mediaPlaylistUrl: string;
  segments: string[];
  /** #EXT-X-MAP の初期化セグメント（fMP4 の場合） */
  initSegmentUrl?: string;
  isFmp4: boolean;
  /** init + セグメントの合計パーツ数（進捗表示用） */
  totalParts: number;
}

export type HlsPlanResolution =
  | { supported: true; plan: HlsDownloadPlan }
  | { supported: false; reason: string };

export type MediaPlaylistIssue =
  | "invalid-playlist"
  | "encrypted"
  | "byterange"
  | "map-byterange"
  | "live-playlist"
  | "gap-segment"
  | "no-segments";

export type HlsPlaylistFetcher = (url: string) => Promise<string>;

const MAX_PLAYLIST_DEPTH = 3;

/**
 * Parses an HLS attribute list such as
 * `BANDWIDTH=1280000,CODECS="avc1.4d401f,mp4a.40.2",RESOLUTION=1280x720`.
 * Quoted values may contain commas.
 */
export function parseAttributeList(input: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  let index = 0;

  while (index < input.length) {
    while (
      index < input.length &&
      (input[index] === "," || input[index] === " " || input[index] === "\t")
    ) {
      index++;
    }

    if (index >= input.length) break;

    const equalsIndex = input.indexOf("=", index);
    if (equalsIndex === -1) break;

    const key = input.slice(index, equalsIndex).trim().toUpperCase();
    index = equalsIndex + 1;

    let value: string;

    if (input[index] === '"') {
      index++;
      const start = index;
      while (index < input.length && input[index] !== '"') {
        index++;
      }
      value = input.slice(start, index);
      index++; // closing quote
      while (index < input.length && input[index] !== ",") {
        index++;
      }
    } else {
      const start = index;
      while (index < input.length && input[index] !== ",") {
        index++;
      }
      value = input.slice(start, index).trim();
    }

    if (key) {
      attributes[key] = value;
    }
  }

  return attributes;
}

function resolveHlsUrl(reference: string, baseUrl: string): string | undefined {
  try {
    return new URL(reference, baseUrl).toString();
  } catch {
    return undefined;
  }
}

function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

export function isMasterPlaylist(text: string): boolean {
  return splitLines(text).some((line) =>
    line.trim().startsWith("#EXT-X-STREAM-INF:")
  );
}

/**
 * Returns true when the master playlist has an encrypted EXT-X-SESSION-KEY
 * (any METHOD other than NONE).
 */
export function hasEncryptedSessionKey(text: string): boolean {
  for (const rawLine of splitLines(text)) {
    const line = rawLine.trim();
    if (!line.startsWith("#EXT-X-SESSION-KEY:")) continue;

    const attributes = parseAttributeList(
      line.slice("#EXT-X-SESSION-KEY:".length)
    );
    const method = (attributes.METHOD ?? "").trim().toUpperCase();

    if (method !== "NONE") {
      return true;
    }
  }

  return false;
}

/**
 * Returns true when the master playlist declares a separate audio rendition
 * (an EXT-X-MEDIA of TYPE=AUDIO with a URI). A single media playlist fetch
 * cannot include that audio, so such streams are left to ffmpeg.
 */
export function hasSeparateAudioRendition(text: string): boolean {
  for (const rawLine of splitLines(text)) {
    const line = rawLine.trim();
    if (!line.startsWith("#EXT-X-MEDIA:")) continue;

    const attributes = parseAttributeList(line.slice("#EXT-X-MEDIA:".length));

    if (
      (attributes.TYPE ?? "").trim().toUpperCase() === "AUDIO" &&
      attributes.URI
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Parses a master playlist into variants. Variant URIs are resolved with
 * `new URL(uri, baseUrl)`, so relative paths, absolute paths and query
 * strings all work.
 */
export function parseMasterPlaylist(
  text: string,
  baseUrl: string
): HlsVariant[] {
  const lines = splitLines(text);
  const variants: HlsVariant[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    if (!line.startsWith("#EXT-X-STREAM-INF:")) {
      continue;
    }

    const attributes = parseAttributeList(
      line.slice("#EXT-X-STREAM-INF:".length)
    );

    let variantUri: string | undefined;

    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j].trim();

      if (!candidate) continue;
      if (candidate.startsWith("#")) continue;

      variantUri = candidate;
      i = j;
      break;
    }

    if (!variantUri) continue;

    const url = resolveHlsUrl(variantUri, baseUrl);
    if (!url) continue;

    const resolutionMatch = (attributes.RESOLUTION ?? "").match(
      /^(\d+)x(\d+)$/i
    );

    variants.push({
      url,
      bandwidth: Number(attributes.BANDWIDTH ?? 0) || 0,
      width: Number(resolutionMatch?.[1] ?? 0) || 0,
      height: Number(resolutionMatch?.[2] ?? 0) || 0,
    });
  }

  return variants;
}

/**
 * Picks the highest-bandwidth variant. When no variant has a bandwidth
 * value (or on ties), the first variant wins.
 */
export function pickMasterVariant(
  variants: HlsVariant[]
): HlsVariant | undefined {
  if (variants.length === 0) return undefined;

  let best = variants[0];

  for (const variant of variants.slice(1)) {
    if (variant.bandwidth > best.bandwidth) {
      best = variant;
    }
  }

  return best;
}

/**
 * Parses a media playlist. Segment and EXT-X-MAP URIs are resolved against
 * `baseUrl` (the media playlist URL).
 */
export function parseMediaPlaylist(
  text: string,
  baseUrl: string
): ParsedHlsMediaPlaylist {
  const normalized = text.replace(/^\uFEFF/, "").trimStart();

  const playlist: ParsedHlsMediaPlaylist = {
    valid: normalized.startsWith("#EXTM3U"),
    segments: [],
    hasEndList: false,
    hasEncryption: false,
    hasByteRange: false,
    hasMapByteRange: false,
    hasGap: false,
  };

  for (const rawLine of splitLines(normalized)) {
    const line = rawLine.trim();

    if (!line) continue;

    if (line.startsWith("#EXT-X-MAP:")) {
      const attributes = parseAttributeList(line.slice("#EXT-X-MAP:".length));

      if (attributes.BYTERANGE) {
        playlist.hasMapByteRange = true;
      }

      if (attributes.URI) {
        const mapUrl = resolveHlsUrl(attributes.URI, baseUrl);
        if (mapUrl) {
          playlist.mapUrl = mapUrl;
        } else {
          playlist.valid = false;
        }
      }

      continue;
    }

    if (line.startsWith("#EXT-X-KEY:")) {
      const attributes = parseAttributeList(line.slice("#EXT-X-KEY:".length));
      const method = (attributes.METHOD ?? "").trim().toUpperCase();

      if (method !== "NONE") {
        playlist.hasEncryption = true;
      }

      continue;
    }

    if (line.startsWith("#EXT-X-BYTERANGE:")) {
      playlist.hasByteRange = true;
      continue;
    }

    if (line === "#EXT-X-ENDLIST") {
      playlist.hasEndList = true;
      continue;
    }

    if (line === "#EXT-X-GAP") {
      playlist.hasGap = true;
      continue;
    }

    if (line.startsWith("#")) {
      continue;
    }

    const segmentUrl = resolveHlsUrl(line, baseUrl);

    if (segmentUrl) {
      playlist.segments.push(segmentUrl);
    } else {
      playlist.valid = false;
    }
  }

  return playlist;
}

/**
 * Returns the reason to fall back to ffmpeg's direct HLS download, or
 * undefined when the playlist can be fetched segment by segment.
 */
export function getMediaPlaylistIssue(
  playlist: ParsedHlsMediaPlaylist
): MediaPlaylistIssue | undefined {
  if (!playlist.valid) return "invalid-playlist";
  if (playlist.hasEncryption) return "encrypted";
  if (playlist.hasByteRange) return "byterange";
  if (playlist.hasMapByteRange) return "map-byterange";
  if (!playlist.hasEndList) return "live-playlist";
  if (playlist.hasGap) return "gap-segment";
  if (playlist.segments.length === 0) return "no-segments";
  return undefined;
}

/**
 * Resolves the playlist at `url` (a master playlist, a media playlist, or a
 * selected variant URL) into a segment download plan.
 *
 * Returns `{ supported: false, reason }` whenever the stream is not safe to
 * download segment by segment; the caller should then use ffmpeg directly.
 */
export async function resolveHlsDownloadPlan(
  url: string,
  fetchPlaylist: HlsPlaylistFetcher
): Promise<HlsPlanResolution> {
  let playlistUrl = url;

  for (let depth = 0; depth < MAX_PLAYLIST_DEPTH; depth++) {
    if (!isValidHttpUrl(playlistUrl)) {
      return { supported: false, reason: "invalid-url" };
    }

    let text: string;

    try {
      text = await fetchPlaylist(playlistUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { supported: false, reason: `playlist-fetch-failed: ${message}` };
    }

    const normalized = text.replace(/^\uFEFF/, "").trimStart();

    if (!normalized.startsWith("#EXTM3U")) {
      return { supported: false, reason: "invalid-playlist" };
    }

    if (isMasterPlaylist(text)) {
      if (hasEncryptedSessionKey(text)) {
        return { supported: false, reason: "encrypted-session-key" };
      }

      if (hasSeparateAudioRendition(text)) {
        return { supported: false, reason: "separate-audio-rendition" };
      }

      const variants = parseMasterPlaylist(text, playlistUrl);
      const selected = pickMasterVariant(variants);

      if (!selected) {
        return { supported: false, reason: "empty-master-playlist" };
      }

      playlistUrl = selected.url;
      continue;
    }

    const parsed = parseMediaPlaylist(text, playlistUrl);
    const issue = getMediaPlaylistIssue(parsed);

    if (issue) {
      return { supported: false, reason: issue };
    }

    return {
      supported: true,
      plan: {
        mediaPlaylistUrl: playlistUrl,
        segments: parsed.segments,
        initSegmentUrl: parsed.mapUrl,
        isFmp4: parsed.mapUrl !== undefined,
        totalParts: parsed.segments.length + (parsed.mapUrl ? 1 : 0),
      },
    };
  }

  return { supported: false, reason: "master-playlist-too-deep" };
}

/**
 * Escapes a path for an ffmpeg concat demuxer list line.
 * Inside a single-quoted value, a single quote is written as `'\''`.
 */
export function escapeConcatPath(path: string): string {
  return path.replace(/'/g, "'\\''");
}

/**
 * Builds the content of an ffmpeg concat demuxer list file:
 * one `file '<path>'` line per input, in order.
 */
export function buildConcatListContent(paths: string[]): string {
  return paths.map((path) => `file '${escapeConcatPath(path)}'`).join("\n") + "\n";
}
