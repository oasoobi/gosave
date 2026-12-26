/**
 * Verification script for ClipsPage extractor (ClipsSchema / parseClips /
 * extractClipsPage): accepts any metadata in element [1], since video.twlmg.jp
 * returns strings there, and handles the direct-URL format (absolute https://
 * video URL + ["–","–","–"] + "") alongside the legacy ?asset=... format.
 *
 * Run: bun src/engine/tests/clips-page.ts
 */

import {
  extractClipsPage,
  parseClips,
} from "../extractors/clips-page";

let passed = 0;
const failures: string[] = [];

function eq<T>(name: string, actual: T, expected: T): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
    return;
  }
  failures.push(`${name}: expected ${e}, got ${a}`);
  console.error(`FAIL ${name}: expected ${e}, got ${a}`);
}

function ok(name: string, condition: boolean): void {
  if (condition) {
    passed++;
    return;
  }
  failures.push(`${name}: expected truthy, got false`);
  console.error(`FAIL ${name}`);
}

function pageHtml(clipsJson: string): string {
  return `<script>const clips=${clipsJson};</script>`;
}

function parseOk(name: string, clipsJson: string): void {
  try {
    parseClips(pageHtml(clipsJson));
    passed++;
  } catch (e) {
    failures.push(`${name}: unexpected throw ${String(e)}`);
    console.error(`FAIL ${name}: unexpected throw ${String(e)}`);
  }
}

function parseRejects(name: string, clipsJson: string): void {
  try {
    parseClips(pageHtml(clipsJson));
    failures.push(`${name}: expected throw, but parsed`);
    console.error(`FAIL ${name}: expected throw, but parsed`);
  } catch {
    passed++;
  }
}

// ---- parseClips: valid inputs ----

// 既存の数値3つメタ形式
parseOk(
  "parse: numeric metadata [n,n,n]",
  '[["?asset=aaa",[1,2,3],"?asset=cover"]]'
);
eq(
  "parse: numeric metadata returns tuple",
  parseClips(pageHtml('[["?asset=aaa",[1,2,3],"?asset=cover"]]')),
  [["?asset=aaa", [1, 2, 3], "?asset=cover"]]
);

// video.twlmg.jp で返る文字列配列メタ（スクリーンショットのエラー）
parseOk(
  "parse: string metadata [s,s,s]",
  '[["?asset=ihZJh8WOlk",["a","b","c"],"?asset=cover"]]'
);
eq(
  "parse: string metadata returns tuple",
  parseClips(pageHtml('[["?asset=a",["a","b","c"],"?asset=p"]]')),
  [["?asset=a", ["a", "b", "c"], "?asset=p"]]
);

// 混在・空配列・null・オブジェクト等、[1] は何でも許容
parseOk(
  "parse: mixed metadata [s,n]",
  '[["?asset=a",["a",1],"?asset=p"]]'
);
parseOk("parse: empty metadata []", '[["?asset=a",[],"?asset=p"]]');
parseOk(
  "parse: nested metadata",
  '[["?asset=a",[[1,"x"],{"k":2}],"?asset=p"]]'
);
parseOk(
  "parse: null metadata",
  '[["?asset=a",null,"?asset=p"]]'
);
parseOk(
  "parse: object metadata",
  '[["?asset=a",{"k":1},"?asset=p"]]'
);
parseOk("parse: string metadata without poster", '[["?asset=a",["a","b","c"]]]');
parseOk("parse: numeric metadata without poster", '[["?asset=a",[1,2,3]]]');
parseOk(
  "parse: multiple clips",
  '[["?asset=a",["a"],"?asset=p"],["?asset=b",[1,2,3],"?asset=q"]]'
);

// ---- parseClips: invalid inputs still rejected ----

parseRejects("reject: non-string [0]", '[[1,[1,2,3],"?asset=p"]]');
parseRejects("reject: null [0]", '[[null,["a"],"?asset=p"]]');
parseRejects("reject: missing [0]", '[[["a"],"?asset=p"]]');
parseRejects("reject: non-string [2]", '[["?asset=a",["a"],5]]');
parseRejects("reject: null [2]", '[["?asset=a",["a"],null]]');
parseRejects("reject: object [2]", '[["?asset=a",["a"],{"k":1}]]');
parseRejects("reject: missing [1]", '[["?asset=a"]]');
parseRejects("reject: non-array clips", '"not-an-array"');
parseOk("parse: scalar string metadata", '[["?asset=a","meta","?asset=p"]]');

// ---- extractClipsPage: behavior with string metadata ----

const items = extractClipsPage({
  url: "https://video.twlmg.jp/v/ihZJh8WOlk",
  html: pageHtml(
    '[["?asset=ihZJh8WOlk",["a","b","c"],"?asset=hw"],["?asset=other",["d"]]]'
  ),
  title: "video.twlmg.jp",
  mode: "fetch",
});

eq("extract: items length", items.length, 2);
eq("extract: first id", items[0].id, "ihZJh8WOlk");
eq("extract: first title", items[0].title, "video.twlmg.jp #1");
eq(
  "extract: first mediaUrl",
  items[0].mediaUrl,
  "https://video.twlmg.jp/v/ihZJh8WOlk?asset=ihZJh8WOlk"
);
eq(
  "extract: first image from poster",
  items[0].image,
  "https://video.twlmg.jp/v/ihZJh8WOlk?asset=hw"
);
eq("extract: second id", items[1].id, "other");
eq("extract: second title", items[1].title, "video.twlmg.jp #2");
eq("extract: second image undefined when poster omitted", items[1].image, undefined);

// スクリーンショットと同じ形（先頭要素の [1] が文字列配列）でも通る
const screenshotHtml = pageHtml(
  '[["?asset=first",["x","y","z"],"?asset=thumb"],["?asset=second",["x","y","z"],"?asset=thumb"]]'
);
let screenshotError: unknown = null;
try {
  extractClipsPage({
    url: "https://video.twlmg.jp/v/ihZJh8WOlk",
    html: screenshotHtml,
    title: "page",
    mode: "fetch",
  });
} catch (e) {
  screenshotError = e;
}
eq("extract: string metadata page parses without error", screenshotError, null);

// ---- extractClipsPage: direct URL format (real video.twlmg.jp payload) ----
// JSON エスケープ（\/ と \u2013）、パーセントエンコード（%20・日本語）、
// 大文字拡張子 .MOV、空文字ポスター "" を含む実 payload と同じ形。
const R2 = "https://pub-245915f48a7c42f6894833ab3370f4a1.r2.dev";
const realClipsJson =
  '[' +
  '["https:\\/\\/pub-245915f48a7c42f6894833ab3370f4a1.r2.dev\\/937bdb4541cd44179cb4b1678bc1ee19.MOV",["\\u2013","\\u2013","\\u2013"],""],' +
  '["https:\\/\\/pub-245915f48a7c42f6894833ab3370f4a1.r2.dev\\/lv_0_20260228141833_1772638839369%202.mp4",["\\u2013","\\u2013","\\u2013"],""],' +
  '["https:\\/\\/pub-245915f48a7c42f6894833ab3370f4a1.r2.dev\\/%E3%82%B7%E3%83%BC%E3%82%B1%E3%83%B3%E3%82%B9%2005.mp4",["\\u2013","\\u2013","\\u2013"],""]' +
  ']';

// parseClips が JSON エスケープを解いて en-dash の文字列配列として読む
eq("direct parse: en-dash metadata decoded", parseClips(pageHtml(realClipsJson))[0][1], ["–", "–", "–"]);
eq("direct parse: direct URL unescaped", parseClips(pageHtml(realClipsJson))[0][0], `${R2}/937bdb4541cd44179cb4b1678bc1ee19.MOV`);

const directItems = extractClipsPage({
  url: "https://video.twlmg.jp/v/ihZJh8WOlk",
  html: pageHtml(realClipsJson),
  title: "video.twlmg.jp",
  mode: "fetch",
});

eq("direct: items length", directItems.length, 3);
eq(
  "direct: item0 mediaUrl is exact R2 URL (not prefixed with page URL)",
  directItems[0].mediaUrl,
  `${R2}/937bdb4541cd44179cb4b1678bc1ee19.MOV`
);
eq(
  "direct: item0 title is filename with uppercase .MOV",
  directItems[0].title,
  "937bdb4541cd44179cb4b1678bc1ee19.MOV"
);
eq("direct: item0 id is the full direct URL", directItems[0].id, directItems[0].mediaUrl);
eq("direct: item0 image undefined for empty poster", directItems[0].image, undefined);
eq(
  "direct: item0 pageUrl stays the page URL",
  directItems[0].pageUrl,
  "https://video.twlmg.jp/v/ihZJh8WOlk"
);
eq(
  "direct: item1 mediaUrl keeps %20 encoding",
  directItems[1].mediaUrl,
  `${R2}/lv_0_20260228141833_1772638839369%202.mp4`
);
eq(
  "direct: item1 title decodes %20 to a space",
  directItems[1].title,
  "lv_0_20260228141833_1772638839369 2.mp4"
);
eq(
  "direct: item2 mediaUrl keeps Japanese percent-encoding",
  directItems[2].mediaUrl,
  `${R2}/%E3%82%B7%E3%83%BC%E3%82%B1%E3%83%B3%E3%82%B9%2005.mp4`
);
eq(
  "direct: item2 title decodes Japanese filename",
  directItems[2].title,
  "シーケンス 05.mp4"
);
eq(
  "direct: item2 id is the full direct URL",
  directItems[2].id,
  `${R2}/%E3%82%B7%E3%83%BC%E3%82%B1%E3%83%B3%E3%82%B9%2005.mp4`
);
ok(
  "direct: all ids are unique",
  new Set(directItems.map((i) => i.id)).size === 3
);
ok(
  "direct: no mediaUrl contains video.twlmg.jp",
  directItems.every((i) => !(i.mediaUrl ?? "").includes("video.twlmg.jp"))
);
ok(
  "direct: all images are undefined when poster is empty string",
  directItems.every((i) => i.image === undefined)
);

// ---- extractClipsPage: direct URL posters / schemes / edge cases ----

const posterItems = extractClipsPage({
  url: "https://video.twlmg.jp/v/ihZJh8WOlk",
  html: pageHtml(
    '[' +
      '["https://cdn.example/a.mp4",["–","–","–"],"https://cdn.example/poster.jpg"],' +
      '["http://cdn.example/b.mov",["–"],"https://cdn.example/p2.png"],' +
      '["https://cdn.example/c.mp4",["–"]]' +
      ']'
  ),
  title: "video.twlmg.jp",
  mode: "fetch",
});

eq(
  "direct: absolute https poster passes through untouched",
  posterItems[0].image,
  "https://cdn.example/poster.jpg"
);
eq(
  "direct: http:// direct media URL passes through untouched",
  posterItems[1].mediaUrl,
  "http://cdn.example/b.mov"
);
eq(
  "direct: absolute poster on http media also passes through",
  posterItems[1].image,
  "https://cdn.example/p2.png"
);
eq("direct: http:// direct title is basename", posterItems[1].title, "b.mov");
eq(
  "direct: omitted poster yields undefined image",
  posterItems[2].image,
  undefined
);

// 壊れたパーセントエンコードでも例外にせず、生のファイル名にフォールバック
let malformedError: unknown = null;
let malformedItems: ReturnType<typeof extractClipsPage> = [];
try {
  malformedItems = extractClipsPage({
    url: "https://video.twlmg.jp/v/ihZJh8WOlk",
    html: pageHtml('[ ["https://cdn.example/bad%E0%A4%A.mp4",["–"],""] ]'),
    title: "video.twlmg.jp",
    mode: "fetch",
  });
} catch (e) {
  malformedError = e;
}
eq("direct: malformed %E0%A4%A filename does not throw", malformedError, null);
eq(
  "direct: malformed %E0%A4%A title falls back to raw basename",
  malformedItems[0].title,
  "bad%E0%A4%A.mp4"
);
eq(
  "direct: malformed %E0%A4%A mediaUrl stays untouched",
  malformedItems[0].mediaUrl,
  "https://cdn.example/bad%E0%A4%A.mp4"
);

// パス末尾が / でファイル名が無い場合は base #n にフォールバック
const noNameItems = extractClipsPage({
  url: "https://video.twlmg.jp/v/ihZJh8WOlk",
  html: pageHtml(
    '[["https://cdn.example/",["–"],""],["https://cdn.example/dir/",["–"]]]'
  ),
  title: "video.twlmg.jp",
  mode: "fetch",
});
eq(
  "direct: URL ending with / falls back to base #1",
  noNameItems[0].title,
  "video.twlmg.jp #1"
);
eq(
  "direct: directory URL ending with / falls back to base #2",
  noNameItems[1].title,
  "video.twlmg.jp #2"
);

// 直URL内の ?asset= を id として拾わず、パス名からタイトルを取る
const queryItems = extractClipsPage({
  url: "https://video.twlmg.jp/v/ihZJh8WOlk",
  html: pageHtml(
    '[["https://cdn.example/v.mp4?asset=inner",["–"],""]]'
  ),
  title: "video.twlmg.jp",
  mode: "fetch",
});
eq(
  "direct: query ?asset= inside direct URL keeps full URL as id",
  queryItems[0].id,
  "https://cdn.example/v.mp4?asset=inner"
);
eq(
  "direct: query inside direct URL keeps mediaUrl untouched",
  queryItems[0].mediaUrl,
  "https://cdn.example/v.mp4?asset=inner"
);
eq(
  "direct: query inside direct URL uses pathname basename as title",
  queryItems[0].title,
  "v.mp4"
);

// ---- extractClipsPage: legacy ?asset= format stays unchanged ----

const legacyItems = extractClipsPage({
  url: "https://video.twlmg.jp/v/ihZJh8WOlk",
  html: pageHtml('[["asset=plain",["–"],""]]'),
  title: "video.twlmg.jp",
  mode: "fetch",
});
eq(
  "legacy: asset without ? still becomes ?asset= query",
  legacyItems[0].mediaUrl,
  "https://video.twlmg.jp/v/ihZJh8WOlk?asset=plain"
);
eq("legacy: id extracted from asset param", legacyItems[0].id, "plain");
eq("legacy: title remains base #1", legacyItems[0].title, "video.twlmg.jp #1");
eq("legacy: empty poster yields undefined image", legacyItems[0].image, undefined);

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} clips-page test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} clips-page checks passed`);
