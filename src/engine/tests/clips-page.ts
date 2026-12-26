/**
 * Verification script for ClipsPage extractor (ClipsSchema / parseClips /
 * extractClipsPage): accepts any metadata in element [1], since video.twlmg.jp
 * returns strings there.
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

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} clips-page test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} clips-page checks passed`);
