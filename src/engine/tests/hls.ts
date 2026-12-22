/**
 * Verification script for src/engine/hls.ts.
 *
 * Run: bun src/engine/tests/hls.ts
 */

import {
  buildConcatListContent,
  escapeConcatPath,
  getMediaPlaylistIssue,
  hasEncryptedSessionKey,
  hasSeparateAudioRendition,
  isMasterPlaylist,
  parseAttributeList,
  parseMasterPlaylist,
  parseMediaPlaylist,
  pickMasterVariant,
  resolveHlsDownloadPlan,
} from "../hls";

let passed = 0;
const failures: string[] = [];

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed++;
    return;
  }

  const message = detail ? `${name}: ${detail}` : name;
  failures.push(message);
  console.error(`FAIL ${message}`);
}

function eq<T>(name: string, actual: T, expected: T): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);

  check(name, a === e, `expected ${e}, got ${a}`);
}

function testAttributeList(): void {
  const attrs = parseAttributeList(
    'BANDWIDTH=1280000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="audio-0",FRAME-RATE=30.000'
  );

  eq("attr: BANDWIDTH", attrs.BANDWIDTH, "1280000");
  eq("attr: RESOLUTION", attrs.RESOLUTION, "1280x720");
  eq("attr: quoted comma CODECS", attrs.CODECS, "avc1.4d401f,mp4a.40.2");
  eq("attr: trailing quoted AUDIO", attrs.AUDIO, "audio-0");
  eq("attr: FRAME-RATE", attrs["FRAME-RATE"], "30.000");
}

function testMasterPlaylist(): void {
  const master = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360",
    "low/index.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS=\"avc1.4d401f,mp4a.40.2\"",
    "/vod/high/index.m3u8?token=abc",
    "#EXT-X-STREAM-INF:BANDWIDTH=1400000",
    "https://cdn.example.com/mid.m3u8",
  ].join("\n");

  const base = "https://example.com/videos/master.m3u8?x=1";

  check("master: detected", isMasterPlaylist(master));
  check("media: not master", !isMasterPlaylist("#EXTM3U\n#EXTINF:1,\nseg.ts\n#EXT-X-ENDLIST\n"));

  const variants = parseMasterPlaylist(master, base);

  eq("master: variant count", variants.length, 3);
  eq("master: relative variant", variants[0].url, "https://example.com/videos/low/index.m3u8");
  eq("master: absolute-path variant with query", variants[1].url, "https://example.com/vod/high/index.m3u8?token=abc");
  eq("master: absolute URL variant", variants[2].url, "https://cdn.example.com/mid.m3u8");
  eq("master: resolution parsed", [variants[1].width, variants[1].height], [1280, 720]);
  eq("master: bandwidth parsed", variants[1].bandwidth, 2500000);

  const selected = pickMasterVariant(variants);
  eq("master: highest bandwidth picked", selected?.url, "https://example.com/vod/high/index.m3u8?token=abc");

  const noBandwidth = parseMasterPlaylist(
    "#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=640x360\nfirst.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\nsecond.m3u8\n",
    "https://example.com/master.m3u8"
  );
  eq("master: first variant when no bandwidth", pickMasterVariant(noBandwidth)?.url, "https://example.com/first.m3u8");
  eq("master: empty variants", pickMasterVariant([]), undefined);
  eq("master: no STREAM-INF gives empty", parseMasterPlaylist("#EXTM3U\n#EXTINF:1,\nseg.ts\n", base).length, 0);
}

function testMediaPlaylist(): void {
  const media = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-TARGETDURATION:10",
    '#EXT-X-MAP:URI="init.mp4"',
    "#EXTINF:10.0,",
    "seg0.m4s",
    "#EXTINF:10.0,",
    "/abs/seg1.m4s?token=1",
    "#EXTINF:10.0,",
    "../shared/seg2.m4s",
    "#EXTINF:10.0,",
    "https://other.example/seg3.m4s",
    "#EXTINF:10.0,",
    "seg4.m4s?part=last",
    "#EXT-X-ENDLIST",
  ].join("\n");

  const base = "https://example.com/a/b/playlist.m3u8?session=9";
  const parsed = parseMediaPlaylist(media, base);

  check("media: valid", parsed.valid);
  eq("media: segment count", parsed.segments.length, 5);
  eq("media: relative segment", parsed.segments[0], "https://example.com/a/b/seg0.m4s");
  eq("media: absolute-path segment with query", parsed.segments[1], "https://example.com/abs/seg1.m4s?token=1");
  eq("media: parent-relative segment", parsed.segments[2], "https://example.com/a/shared/seg2.m4s");
  eq("media: absolute URL segment", parsed.segments[3], "https://other.example/seg3.m4s");
  eq("media: query segment", parsed.segments[4], "https://example.com/a/b/seg4.m4s?part=last");
  eq("media: map URI resolved", parsed.mapUrl, "https://example.com/a/b/init.mp4");
  check("media: ENDLIST found", parsed.hasEndList);
  eq("media: no issue", getMediaPlaylistIssue(parsed), undefined);

  // CRLF + UTF-8 BOM
  const crlf = "\uFEFF#EXTM3U\r\n#EXTINF:4,\r\nseg.ts\r\n#EXT-X-ENDLIST\r\n";
  const parsedCrlf = parseMediaPlaylist(crlf, "https://example.com/live/p.m3u8");
  check("media: CRLF + BOM valid", parsedCrlf.valid);
  eq("media: CRLF segment", parsedCrlf.segments, ["https://example.com/live/seg.ts"]);

  const mapWithByteRange = parseMediaPlaylist(
    '#EXTM3U\n#EXT-X-MAP:URI="init.mp4",BYTERANGE="100@0"\n#EXTINF:1,\nseg.m4s\n#EXT-X-ENDLIST\n',
    base
  );
  eq("media: MAP BYTERANGE issue", getMediaPlaylistIssue(mapWithByteRange), "map-byterange");

  const gap = parseMediaPlaylist(
    "#EXTM3U\n#EXTINF:1,\nseg0.ts\n#EXT-X-GAP\n#EXTINF:1,\nseg1.ts\n#EXT-X-ENDLIST\n",
    base
  );
  eq("media: GAP issue", getMediaPlaylistIssue(gap), "gap-segment");

  const badSegmentUrl = parseMediaPlaylist(
    "#EXTM3U\n#EXTINF:1,\nhttp://[invalid\n#EXT-X-ENDLIST\n",
    base
  );
  eq("media: unresolvable URL marks invalid", getMediaPlaylistIssue(badSegmentUrl), "invalid-playlist");
}

function testFallbackDecisions(): void {
  const base = "https://example.com/v/p.m3u8";

  const keyNone = parseMediaPlaylist(
    '#EXTM3U\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:1,\na.ts\n#EXT-X-ENDLIST\n',
    base
  );
  check("fallback: METHOD=NONE allowed", !keyNone.hasEncryption);
  eq("fallback: METHOD=NONE no issue", getMediaPlaylistIssue(keyNone), undefined);

  const aes128 = parseMediaPlaylist(
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x00000000000000000000000000000001\n#EXTINF:1,\na.ts\n#EXT-X-ENDLIST\n',
    base
  );
  eq("fallback: AES-128 encrypted", getMediaPlaylistIssue(aes128), "encrypted");

  const sampleAes = parseMediaPlaylist(
    '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key"\n#EXTINF:1,\na.ts\n#EXT-X-ENDLIST\n',
    base
  );
  eq("fallback: SAMPLE-AES encrypted", getMediaPlaylistIssue(sampleAes), "encrypted");

  const keyWithoutMethod = parseMediaPlaylist(
    '#EXTM3U\n#EXT-X-KEY:URI="key.bin"\n#EXTINF:1,\na.ts\n#EXT-X-ENDLIST\n',
    base
  );
  eq("fallback: KEY without METHOD encrypted", getMediaPlaylistIssue(keyWithoutMethod), "encrypted");

  const byteRange = parseMediaPlaylist(
    "#EXTM3U\n#EXTINF:1,\n#EXT-X-BYTERANGE:1000@0\na.ts\n#EXT-X-ENDLIST\n",
    base
  );
  eq("fallback: BYTERANGE", getMediaPlaylistIssue(byteRange), "byterange");

  const live = parseMediaPlaylist(
    "#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\na.ts\n",
    base
  );
  eq("fallback: live without ENDLIST", getMediaPlaylistIssue(live), "live-playlist");

  const noSegments = parseMediaPlaylist("#EXTM3U\n#EXT-X-ENDLIST\n", base);
  eq("fallback: zero segments", getMediaPlaylistIssue(noSegments), "no-segments");

  const invalid = parseMediaPlaylist("<html>not a playlist</html>", base);
  eq("fallback: invalid text", getMediaPlaylistIssue(invalid), "invalid-playlist");

  const sessionKey = [
    "#EXTM3U",
    '#EXT-X-SESSION-KEY:METHOD=AES-128,URI="key.bin"',
    "#EXT-X-STREAM-INF:BANDWIDTH=1000",
    "v/index.m3u8",
  ].join("\n");
  check("fallback: master encrypted session key", hasEncryptedSessionKey(sessionKey));
  check(
    "fallback: master METHOD=NONE session key allowed",
    !hasEncryptedSessionKey('#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=NONE\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n')
  );

  const separateAudio = [
    "#EXTM3U",
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-0",NAME="English",DEFAULT=YES,URI="audio/en.m3u8"',
    "#EXT-X-STREAM-INF:BANDWIDTH=1000,AUDIO=\"audio-0\"",
    "video/index.m3u8",
  ].join("\n");
  check("fallback: separate audio rendition detected", hasSeparateAudioRendition(separateAudio));
  check(
    "fallback: muxed audio not detected as separate",
    !hasSeparateAudioRendition(
      '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-0",NAME="English",DEFAULT=YES\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nv.m3u8\n'
    )
  );
  check(
    "fallback: VIDEO rendition ignored",
    !hasSeparateAudioRendition('#EXTM3U\n#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="v",URI="v.m3u8"\n')
  );
}

function testConcatList(): void {
  eq("concat: escape single quote", escapeConcatPath("a'b"), "a'\\''b");
  eq(
    "concat: escape file URI",
    escapeConcatPath("file:///var/app/Caches/hls_1/it's.ts"),
    "file:///var/app/Caches/hls_1/it'\\''s.ts"
  );

  const content = buildConcatListContent([
    "file:///cache/hls_1/segment_00000.ts",
    "file:///cache/dir with space/segment'1.ts",
  ]);

  eq(
    "concat: list content",
    content,
    "file 'file:///cache/hls_1/segment_00000.ts'\n" +
      "file 'file:///cache/dir with space/segment'\\''1.ts'\n"
  );
  eq("concat: empty list", buildConcatListContent([]), "\n");
}

async function testResolvePlan(): Promise<void> {
  const masterText = [
    "#EXTM3U",
    "#EXT-X-STREAM-INF:BANDWIDTH=500000",
    "low/index.m3u8",
    "#EXT-X-STREAM-INF:BANDWIDTH=3000000",
    "high/index.m3u8?token=xyz",
  ].join("\n");

  const mediaText = [
    "#EXTM3U",
    "#EXT-X-TARGETDURATION:6",
    "#EXTINF:6.0,",
    "seg0.ts",
    "#EXTINF:6.0,",
    "seg1.ts?part=2",
    "#EXTINF:6.0,",
    "/cdn/seg2.ts",
    "#EXT-X-ENDLIST",
  ].join("\n");

  const requested: string[] = [];
  const resolved = await resolveHlsDownloadPlan(
    "https://example.com/vod/master.m3u8?auth=1",
    async (url) => {
      requested.push(url);

      if (url === "https://example.com/vod/master.m3u8?auth=1") return masterText;
      if (url === "https://example.com/vod/high/index.m3u8?token=xyz") return mediaText;

      throw new Error(`unexpected ${url}`);
    }
  );

  eq("resolve: master requests", requested, [
    "https://example.com/vod/master.m3u8?auth=1",
    "https://example.com/vod/high/index.m3u8?token=xyz",
  ]);

  if (resolved.supported) {
    eq("resolve: media playlist URL", resolved.plan.mediaPlaylistUrl, "https://example.com/vod/high/index.m3u8?token=xyz");
    eq("resolve: segments resolved against variant URL", resolved.plan.segments, [
      "https://example.com/vod/high/seg0.ts",
      "https://example.com/vod/high/seg1.ts?part=2",
      "https://example.com/cdn/seg2.ts",
    ]);
    check("resolve: not fMP4", !resolved.plan.isFmp4);
    eq("resolve: init undefined", resolved.plan.initSegmentUrl, undefined);
    eq("resolve: totalParts", resolved.plan.totalParts, 3);
  } else {
    check("resolve: master->media supported", false, resolved.reason);
  }

  // Selected quality URL (media playlist directly) with fMP4 init
  const fmp4Text = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    '#EXT-X-MAP:URI="init.mp4"',
    "#EXTINF:4,",
    "part0.m4s",
    "#EXTINF:4,",
    "part1.m4s",
    "#EXT-X-ENDLIST",
  ].join("\n");

  const selectedRequested: string[] = [];
  const selectedPlan = await resolveHlsDownloadPlan(
    "https://cdn.example.com/stream/720p.m3u8?sig=abc",
    async (url) => {
      selectedRequested.push(url);
      return fmp4Text;
    }
  );

  eq("resolve: selected variant fetched once", selectedRequested, [
    "https://cdn.example.com/stream/720p.m3u8?sig=abc",
  ]);

  if (selectedPlan.supported) {
    check("resolve: fMP4 detected", selectedPlan.plan.isFmp4);
    eq("resolve: init URL", selectedPlan.plan.initSegmentUrl, "https://cdn.example.com/stream/init.mp4");
    eq("resolve: fMP4 totalParts includes init", selectedPlan.plan.totalParts, 3);
  } else {
    check("resolve: fMP4 supported", false, selectedPlan.reason);
  }

  // Fallback reasons surfaced through resolveHlsDownloadPlan
  const liveResult = await resolveHlsDownloadPlan(
    "https://example.com/live/master.m3u8",
    async () => "#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nseg.ts\n"
  );
  check("resolve: live fallback", !liveResult.supported && liveResult.reason === "live-playlist");

  const fetchFail = await resolveHlsDownloadPlan(
    "https://example.com/p.m3u8",
    async () => {
      throw new Error("Playlist request failed: 403");
    }
  );
  check(
    "resolve: fetch failure fallback reason",
    !fetchFail.supported && fetchFail.reason.startsWith("playlist-fetch-failed: "),
    fetchFail.supported ? "supported" : fetchFail.reason
  );

  const invalidResult = await resolveHlsDownloadPlan(
    "https://example.com/p.m3u8",
    async () => "<html>nope</html>"
  );
  check("resolve: invalid playlist fallback", !invalidResult.supported && invalidResult.reason === "invalid-playlist");

  const emptyMaster = await resolveHlsDownloadPlan(
    "https://example.com/m.m3u8",
    async () => "#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=NONE\n"
  );
  // No STREAM-INF -> treated as media playlist with no ENDLIST; must still fall back.
  check("resolve: master-like text without segments falls back", !emptyMaster.supported);

  const masterNoVariants = await resolveHlsDownloadPlan(
    "https://example.com/m.m3u8",
    async () => "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\n#EXT-X-ENDLIST\n"
  );
  check(
    "resolve: empty master variants fallback",
    !masterNoVariants.supported && masterNoVariants.reason === "empty-master-playlist",
    masterNoVariants.supported ? "supported" : masterNoVariants.reason
  );

  const encryptedSession = await resolveHlsDownloadPlan(
    "https://example.com/m.m3u8",
    async () => '#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="skd://x"\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n'
  );
  check(
    "resolve: encrypted session key fallback",
    !encryptedSession.supported && encryptedSession.reason === "encrypted-session-key"
  );

  const separateAudio = await resolveHlsDownloadPlan(
    "https://example.com/m.m3u8",
    async () => '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n'
  );
  check(
    "resolve: separate audio fallback",
    !separateAudio.supported && separateAudio.reason === "separate-audio-rendition"
  );

  let loopCalls = 0;
  const tooDeep = await resolveHlsDownloadPlan(
    "https://example.com/m.m3u8",
    async () => {
      loopCalls++;
      return "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nm.m3u8\n";
    }
  );
  check(
    "resolve: master loop guard",
    !tooDeep.supported && tooDeep.reason === "master-playlist-too-deep"
  );
  eq("resolve: master loop fetch count", loopCalls, 3);

  const invalidUrl = await resolveHlsDownloadPlan("not a url", async () => "#EXTM3U\n");
  check("resolve: invalid URL fallback", !invalidUrl.supported && invalidUrl.reason === "invalid-url");
}

async function main(): Promise<void> {
  testAttributeList();
  testMasterPlaylist();
  testMediaPlaylist();
  testFallbackDecisions();
  testConcatList();
  await testResolvePlan();

  if (failures.length > 0) {
    console.error(`\n${failures.length} failed, ${passed} passed`);
    throw new Error(`${failures.length} HLS test(s) failed`);
  }

  console.log(`All ${passed} HLS checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
