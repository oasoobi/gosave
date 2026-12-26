/**
 * Verification script for GoFile.io folder support.
 * (extractor / pure builder / WebView injected crawl script)
 *
 * Run: bun src/engine/tests/gofile-folders.ts
 */

import type { CapturedResponse, ScrapeDocument } from "../types";
import type { GoFileMetadata } from "../adapters/gofile-io/api";
import {
  buildGoFileItemsFromPages,
  DEFAULT_GOFILE_MAX_DEPTH,
  DEFAULT_GOFILE_MAX_FOLDERS,
  DEFAULT_GOFILE_MAX_ITEMS,
  DEFAULT_GOFILE_MAX_PAGES,
  extractGoFile,
  parseGoFileContentId,
  parseGoFileRootCode,
  type GoFileFolderPage,
} from "../extractors/gofile-io";
import { buildInjectedScript } from "../../webview/contents-capture-script";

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
  console.error(`FAIL ${name}: expected truthy, got false`);
}

async function expectThrows(
  name: string,
  fn: () => Promise<unknown> | unknown,
): Promise<Error | undefined> {
  try {
    await fn();
    failures.push(`${name}: expected an error, but it resolved`);
    console.error(`FAIL ${name}: expected an error`);
    return undefined;
  } catch (error) {
    passed++;
    return error instanceof Error ? error : new Error(String(error));
  }
}

function meta(overrides: Partial<GoFileMetadata> = {}): GoFileMetadata {
  return {
    totalCount: 0,
    totalPages: 1,
    page: 1,
    pageSize: 100,
    hasNextPage: false,
    ...overrides,
  };
}

function fileItem(
  id: string,
  name: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    type: "file",
    name,
    code: id.slice(0, 8).toUpperCase(),
    link: `https://store1.gofile.io/download/web/${id}/${name}`,
    thumbnail: `https://thumb.gofile.io/${id}.jpg`,
    ...overrides,
  };
}

function folderItem(
  id: string,
  name: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    type: "folder",
    name,
    code: id.slice(0, 8).toUpperCase(),
    ...overrides,
  };
}

function folderJson(
  id: string,
  code: string,
  name: string,
  children: Record<string, unknown>,
  options: {
    meta?: Partial<GoFileMetadata>;
    status?: string;
    data?: Record<string, unknown>;
  } = {},
): Record<string, unknown> {
  return {
    status: options.status ?? "ok",
    data: {
      canAccess: true,
      id,
      type: "folder",
      name,
      code,
      children,
      ...options.data,
    },
    metadata: meta(options.meta),
  };
}

function contentsResponse(
  contentId: string,
  page: number,
  json: unknown,
  status = 200,
): CapturedResponse {
  return {
    url: `https://api.gofile.io/contents/${encodeURIComponent(contentId)}?page=${page}&pageSize=100&sortField=name&sortDirection=1`,
    status,
    body: typeof json === "string" ? json : JSON.stringify(json),
  };
}

function makeDoc(
  responses: CapturedResponse[],
  options: { url?: string; token?: string | null } = {},
): ScrapeDocument {
  const token = options.token === undefined ? "tok123" : options.token;
  return {
    url: options.url ?? "https://gofile.io/d/ROOTCODE",
    html: "",
    title: "",
    mode: "webview",
    responses,
    cookies: token ? { accountToken: token } : undefined,
  };
}

function toPages(responses: CapturedResponse[]): GoFileFolderPage[] {
  return responses.map((r) => {
    const json = r.status >= 200 && r.status < 300 ? JSON.parse(r.body) : null;
    return {
      contentId: parseGoFileContentId(r.url) ?? "",
      page: json?.metadata?.page ?? 1,
      status: r.status,
      json,
    };
  });
}

// ---- URL parsing helpers ----
{
  eq(
    "parse contentId: uuid",
    parseGoFileContentId(
      "https://api.gofile.io/contents/9f8e7d6c-5b4a-3928-1716-151413121110?page=1&pageSize=100",
    ),
    "9f8e7d6c-5b4a-3928-1716-151413121110",
  );
  eq(
    "parse contentId: code with trailing slash",
    parseGoFileContentId("https://api.gofile.io/contents/x7k2p9Qm/?page=2"),
    "x7k2p9Qm",
  );
  eq(
    "parse contentId: percent-encoded",
    parseGoFileContentId("https://api.gofile.io/contents/a%20b"),
    "a b",
  );
  eq(
    "parse contentId: other host",
    parseGoFileContentId("https://example.com/contents/abc"),
    null,
  );
  eq("parse contentId: other path", parseGoFileContentId("https://api.gofile.io/accounts"), null);
  eq("parse contentId: nested path", parseGoFileContentId("https://api.gofile.io/contents/a/b"), null);
  eq("parse contentId: invalid url", parseGoFileContentId("not a url"), null);

  eq("parse rootCode: share url", parseGoFileRootCode("https://gofile.io/d/AbC12345"), "AbC12345");
  eq("parse rootCode: www + trailing slash", parseGoFileRootCode("https://www.gofile.io/d/AbC12345/"), "AbC12345");
  eq("parse rootCode: query ignored", parseGoFileRootCode("https://gofile.io/d/AbC12345?x=1"), "AbC12345");
  eq("parse rootCode: other path", parseGoFileRootCode("https://gofile.io/myfiles"), null);
  eq("parse rootCode: other host", parseGoFileRootCode("https://example.com/d/abc"), null);
  eq("parse rootCode: invalid url", parseGoFileRootCode("nope"), null);

  eq("defaults: maxDepth", DEFAULT_GOFILE_MAX_DEPTH, 5);
  eq("defaults: maxFolders", DEFAULT_GOFILE_MAX_FOLDERS, 100);
  eq("defaults: maxPages", DEFAULT_GOFILE_MAX_PAGES, 100);
  eq("defaults: maxItems", DEFAULT_GOFILE_MAX_ITEMS, 1000);
}

// ---- extractor: root only (backward compatible) ----
{
  const root = folderJson("root-uuid", "ROOTCODE", "Root", {
    v1: fileItem("v1", "clip.mp4"),
    img: fileItem("img", "photo.jpg"),
    txt: fileItem("txt", "readme.txt"),
    v2: fileItem("v2", "movie.MOV"),
    broken: { id: "broken", type: "file", name: "nolink.mp4" },
  });

  const items = await extractGoFile(makeDoc([contentsResponse("ROOTCODE", 1, root)]));

  eq("root only: only videos", items.map((i) => i.id), ["v1", "v2"]);
  eq("root only: no folderPath", items.map((i) => i.folderPath), [undefined, undefined]);
  eq(
    "root only: title is file name",
    items.map((i) => i.title),
    ["clip.mp4", "movie.MOV"],
  );
  eq("root only: id", items[0].id, "v1");
  eq(
    "root only: mediaUrl",
    items[0].mediaUrl,
    "https://store1.gofile.io/download/web/v1/clip.mp4",
  );
  eq("root only: pageUrl", items[0].pageUrl, "https://gofile.io/d/V1");
  eq("root only: image", items[0].image, "https://thumb.gofile.io/v1.jpg");
  eq("root only: mediaHeaders", items[0].mediaHeaders, { Cookie: "accountToken=tok123" });
  eq("root only: no media source", items[0].mediaSource, undefined);

  // cookie が無ければ mediaHeaders は undefined
  const noToken = await extractGoFile(
    makeDoc([contentsResponse("ROOTCODE", 1, root)], { token: null }),
  );
  eq("root only: no token -> no mediaHeaders", noToken[0].mediaHeaders, undefined);

  // 2ページ構成（root だけ）
  const page1 = folderJson(
    "root-uuid",
    "ROOTCODE",
    "Root",
    {
      v1: fileItem("v1", "a.mp4"),
      fA: folderItem("fA-uuid", "フォルダA"),
    },
    { meta: { totalCount: 2, totalPages: 2, page: 1, hasNextPage: true } },
  );
  eq("root pages: page1 metadata", page1.metadata, meta({ totalCount: 2, totalPages: 2, page: 1, hasNextPage: true }));
  const page2 = folderJson(
    "root-uuid",
    "ROOTCODE",
    "Root",
    { v2: fileItem("v2", "b.mp4") },
    { meta: { page: 2, totalPages: 2, hasNextPage: false } },
  );
  const subA = folderJson("fA-uuid", "FA000001", "フォルダA", {
    v3: fileItem("v3", "c.mp4"),
  });
  const pages = toPages([
    contentsResponse("ROOTCODE", 1, page1),
    contentsResponse("ROOTCODE", 2, page2),
    contentsResponse("fA-uuid", 1, subA),
  ]);
  const pagedItems = buildGoFileItemsFromPages(pages, { rootCode: "ROOTCODE" });
  eq(
    "root pages: order and folderPath",
    pagedItems.map((i) => [i.id, i.folderPath]),
    [
      ["v1", undefined],
      ["v2", undefined],
      ["v3", ["フォルダA"]],
    ],
  );
}

// ---- extractor: 1 level + 2 levels + folders are not items ----
{
  const root = folderJson("root-uuid", "ROOTCODE", "Root", {
    v1: fileItem("v1", "root.mp4"),
    fA: folderItem("fA-uuid", "フォルダA"),
    fB: folderItem("fB-uuid", "フォルダB"),
    img: fileItem("img", "pic.jpg"),
  });
  const a = folderJson("fA-uuid", "FA000001", "フォルダA", {
    v2: fileItem("v2", "a1.mp4"),
    fC: folderItem("fC-uuid", "サブC"),
  });
  const b = folderJson("fB-uuid", "FB000001", "フォルダB", {
    v3: fileItem("v3", "b1.mov"),
  });
  const c = folderJson("fC-uuid", "FC000001", "サブC", {
    v4: fileItem("v4", "c1.webm"),
  });

  const doc = makeDoc([
    contentsResponse("ROOTCODE", 1, root),
    contentsResponse("fA-uuid", 1, a),
    contentsResponse("fB-uuid", 1, b),
    contentsResponse("fC-uuid", 1, c),
  ]);
  const items = await extractGoFile(doc);

  eq(
    "nested: ids and paths",
    items.map((i) => [i.id, i.folderPath]),
    [
      ["v1", undefined],
      ["v2", ["フォルダA"]],
      ["v3", ["フォルダB"]],
      ["v4", ["フォルダA", "サブC"]],
    ],
  );
  eq(
    "nested: title stays file name",
    items.map((i) => i.title),
    ["root.mp4", "a1.mp4", "b1.mov", "c1.webm"],
  );
  eq(
    "nested: folders themselves are not items",
    items.some(
      (i) =>
        i.id === "fA-uuid" ||
        i.id === "fB-uuid" ||
        i.title === "フォルダA" ||
        i.title === "フォルダB",
    ),
    false,
  );
  eq("nested: folder items excluded by id", items.map((i) => i.id).includes("fA-uuid"), false);
  eq(
    "nested: mediaHeaders on every nested file",
    items.every((i) => i.mediaHeaders?.Cookie === "accountToken=tok123"),
    true,
  );
  eq(
    "nested: pageUrl uses each file code",
    items.map((i) => i.pageUrl),
    [
      "https://gofile.io/d/V1",
      "https://gofile.io/d/V2",
      "https://gofile.io/d/V3",
      "https://gofile.io/d/V4",
    ],
  );
}

// ---- pagination inside a subfolder ----
{
  const root = folderJson("root-uuid", "ROOTCODE", "Root", {
    fA: folderItem("fA-uuid", "Big"),
  });
  const a1 = folderJson(
    "fA-uuid",
    "FA000001",
    "Big",
    { v1: fileItem("v1", "1.mp4"), fB: folderItem("fB-uuid", "Child") },
    { meta: { page: 1, totalPages: 2, hasNextPage: true, totalCount: 3 } },
  );
  const a2 = folderJson(
    "fA-uuid",
    "FA000001",
    "Big",
    { v2: fileItem("v2", "2.mp4") },
    { meta: { page: 2, totalPages: 2, hasNextPage: false, totalCount: 3 } },
  );
  const b = folderJson("fB-uuid", "FB000001", "Child", {
    v3: fileItem("v3", "3.mp4"),
  });

  const pages = toPages([
    contentsResponse("ROOTCODE", 1, root),
    // ページの順序が前後しても metadata.page で並べ直す
    contentsResponse("fA-uuid", 2, a2),
    contentsResponse("fA-uuid", 1, a1),
    contentsResponse("fB-uuid", 1, b),
  ]);
  const items = buildGoFileItemsFromPages(pages, { rootCode: "ROOTCODE" });
  eq(
    "subfolder pagination: all pages merged in order",
    items.map((i) => [i.id, i.folderPath]),
    [
      ["v1", ["Big"]],
      ["v2", ["Big"]],
      ["v3", ["Big", "Child"]],
    ],
  );
}

// ---- duplicate file id dedup ----
{
  const root = folderJson("root-uuid", "ROOTCODE", "Root", {
    v1: fileItem("v1", "same.mp4"),
    fA: folderItem("fA-uuid", "A"),
  });
  const a = folderJson("fA-uuid", "FA000001", "A", {
    v1: fileItem("v1", "same.mp4"),
    v2: fileItem("v2", "other.mp4"),
  });
  const items = await extractGoFile(
    makeDoc([
      contentsResponse("ROOTCODE", 1, root),
      contentsResponse("fA-uuid", 1, a),
    ]),
  );
  eq("dedup: duplicate id returned once", items.map((i) => i.id), ["v1", "v2"]);
  eq("dedup: first occurrence keeps root folderPath", items[0].folderPath, undefined);
}

// ---- cycle guard ----
{
  const root = folderJson("root-uuid", "ROOTCODE", "Root", {
    fA: folderItem("fA-uuid", "A"),
    v1: fileItem("v1", "root.mp4"),
  });
  const a = folderJson("fA-uuid", "FA000001", "A", {
    fSelf: folderItem("fA-uuid", "A"),
    fRoot: folderItem("root-uuid", "Root"),
    fB: folderItem("fB-uuid", "B"),
    v2: fileItem("v2", "a.mp4"),
  });
  const b = folderJson("fB-uuid", "FB000001", "B", {
    fA: folderItem("fA-uuid", "A"),
    v3: fileItem("v3", "b.mp4"),
  });
  const pages = toPages([
    contentsResponse("ROOTCODE", 1, root),
    contentsResponse("fA-uuid", 1, a),
    contentsResponse("fB-uuid", 1, b),
    // 仮にルートの再取得レスポンスが混ざっていても二重に処理しない
    contentsResponse("root-uuid", 1, root),
  ]);
  const items = buildGoFileItemsFromPages(pages, { rootCode: "ROOTCODE" });
  eq(
    "cycle: each folder processed once",
    items.map((i) => i.id),
    ["v1", "v2", "v3"],
  );
  eq(
    "cycle: no duplicated folders in paths",
    items.map((i) => i.folderPath),
    [undefined, ["A"], ["A", "B"]],
  );
}

// ---- accessibility / password protected folders ----
{
  const root = folderJson("root-uuid", "ROOTCODE", "Root", {
    v1: fileItem("v1", "root.mp4"),
    fLocked: folderItem("fLocked-uuid", "ロック"),
    fPrivate: folderItem("fPrivate-uuid", "非公開"),
    fOpen: folderItem("fOpen-uuid", "公開"),
  });
  const locked = {
    status: "error-passwordRequired",
    data: { canAccess: false, id: "fLocked-uuid", type: "folder", name: "ロック", code: "LOCK0001" },
  };
  const privateFolder = {
    status: "ok",
    data: {
      canAccess: false,
      id: "fPrivate-uuid",
      type: "folder",
      name: "非公開",
      code: "PRIV0001",
      public: false,
      children: {},
    },
    metadata: meta(),
  };
  const open = folderJson("fOpen-uuid", "OPEN0001", "公開", {
    v2: fileItem("v2", "ok.mp4"),
  });

  const items = await extractGoFile(
    makeDoc([
      contentsResponse("ROOTCODE", 1, root),
      contentsResponse("fLocked-uuid", 1, locked),
      contentsResponse("fPrivate-uuid", 1, privateFolder),
      contentsResponse("fOpen-uuid", 1, open),
    ]),
  );
  eq(
    "inaccessible subfolders: root and open folder still returned",
    items.map((i) => [i.id, i.folderPath]),
    [
      ["v1", undefined],
      ["v2", ["公開"]],
    ],
  );

  // ルート自体がロックされていたら分かるメッセージで失敗する
  const lockedRoot = {
    status: "error-passwordRequired",
    data: { canAccess: false, id: "root-uuid", type: "folder", name: "Root", code: "ROOTCODE" },
  };
  const err1 = await expectThrows("root locked: throws", () =>
    extractGoFile(makeDoc([contentsResponse("ROOTCODE", 1, lockedRoot)])),
  );
  eq(
    "root locked: message",
    err1?.message,
    "GoFile: このフォルダはパスワードで保護されています",
  );

  const gatedRoot = folderJson(
    "root-uuid",
    "ROOTCODE",
    "Root",
    {},
    { data: { canAccess: false, password: true, passwordStatus: "passwordRequired" } },
  );
  const err2 = await expectThrows("root gate: throws", () =>
    extractGoFile(makeDoc([contentsResponse("ROOTCODE", 1, gatedRoot)])),
  );
  eq(
    "root gate: message",
    err2?.message,
    "GoFile: このフォルダはパスワードで保護されています",
  );

  const privateRoot = folderJson("root-uuid", "ROOTCODE", "Root", {}, {
    data: { canAccess: false, public: false },
  });
  const err3 = await expectThrows("root private: throws", () =>
    extractGoFile(makeDoc([contentsResponse("ROOTCODE", 1, privateRoot)])),
  );
  eq("root private: message", err3?.message, "GoFile: このフォルダは非公開です");

  const expiredRoot = folderJson("root-uuid", "ROOTCODE", "Root", {}, {
    data: { canAccess: false, expire: 1700000000 },
  });
  const err4 = await expectThrows("root expired: throws", () =>
    extractGoFile(makeDoc([contentsResponse("ROOTCODE", 1, expiredRoot)])),
  );
  eq("root expired: message", err4?.message, "GoFile: この共有リンクは期限切れです");
}

// ---- partial failure handling ----
{
  const root = folderJson("root-uuid", "ROOTCODE", "Root", {
    fA: folderItem("fA-uuid", "A"),
    fB: folderItem("fB-uuid", "B"),
  });

  // サブフォルダが HTTP 403
  const err403 = await expectThrows("subfolder 403: throws", () =>
    extractGoFile(
      makeDoc([
        contentsResponse("ROOTCODE", 1, root),
        contentsResponse("fA-uuid", 1, "forbidden", 403),
        contentsResponse("fB-uuid", 1, folderJson("fB-uuid", "FB000001", "B", {})),
      ]),
    ),
  );
  ok(
    "subfolder 403: message names the folder and status",
    (err403?.message ?? "").includes("フォルダ「A」") &&
      (err403?.message ?? "").includes("HTTP 403"),
  );

  // 通信エラー（status 0）
  const errNet = await expectThrows("subfolder network error: throws", () =>
    extractGoFile(
      makeDoc([
        contentsResponse("ROOTCODE", 1, root),
        contentsResponse("fA-uuid", 1, "", 0),
        contentsResponse("fB-uuid", 1, folderJson("fB-uuid", "FB000001", "B", {})),
      ]),
    ),
  );
  ok(
    "subfolder network error: message",
    (errNet?.message ?? "").includes("フォルダ「A」") &&
      (errNet?.message ?? "").includes("通信エラー"),
  );

  // サブフォルダのレスポンスが1件も無い
  const errMissing = await expectThrows("subfolder missing: throws", () =>
    extractGoFile(makeDoc([contentsResponse("ROOTCODE", 1, root)])),
  );
  ok(
    "subfolder missing: message names the folder",
    (errMissing?.message ?? "").includes("フォルダ「A」"),
  );

  // サブフォルダの2ページ目が欠けている（hasNextPage true のまま）
  const aPage1Pending = folderJson(
    "fA-uuid",
    "FA000001",
    "A",
    { v1: fileItem("v1", "1.mp4") },
    { meta: { page: 1, totalPages: 3, hasNextPage: true, totalCount: 3 } },
  );
  const errIncomplete = await expectThrows("subfolder incomplete pages: throws", () =>
    extractGoFile(
      makeDoc([
        contentsResponse("ROOTCODE", 1, root),
        contentsResponse("fA-uuid", 1, aPage1Pending),
        contentsResponse("fB-uuid", 1, folderJson("fB-uuid", "FB000001", "B", { v2: fileItem("v2", "2.mp4") })),
      ]),
    ),
  );
  ok(
    "subfolder incomplete pages: message",
    (errIncomplete?.message ?? "").includes("フォルダ「A」") &&
      (errIncomplete?.message ?? "").includes("1/3 ページまでしか取得できていません"),
  );

  // ルートのページ取りこぼしは従来と同じメッセージ
  const rootPage1Pending = folderJson(
    "root-uuid",
    "ROOTCODE",
    "Root",
    { v1: fileItem("v1", "1.mp4") },
    { meta: { page: 1, totalPages: 2, hasNextPage: true, totalCount: 2 } },
  );
  const errRootIncomplete = await expectThrows("root incomplete pages: throws", () =>
    extractGoFile(makeDoc([contentsResponse("ROOTCODE", 1, rootPage1Pending)])),
  );
  eq(
    "root incomplete pages: message stays same",
    errRootIncomplete?.message,
    "GoFile: 1/2 ページまでしか取得できていません",
  );

  // ルートの2ページ目が HTTP 失敗しても、従来と同じ取りこぼしメッセージになる
  const errRootPage2 = await expectThrows("root page2 502: throws", () =>
    extractGoFile(
      makeDoc([
        contentsResponse("ROOTCODE", 1, rootPage1Pending),
        contentsResponse("ROOTCODE", 2, "bad gateway", 502),
      ]),
    ),
  );
  eq(
    "root page2 502: incomplete message",
    errRootPage2?.message,
    "GoFile: 1/2 ページまでしか取得できていません",
  );

  // 2xx が1件も無い
  const errAllFailed = await expectThrows("all failed: throws", () =>
    extractGoFile(makeDoc([contentsResponse("ROOTCODE", 1, "bad", 500)])),
  );
  eq("all failed: message", errAllFailed?.message, "GoFile API error: 500");

  const errEmpty = await expectThrows("no responses: throws", () =>
    extractGoFile(makeDoc([])),
  );
  eq("no responses: message", errEmpty?.message, "GoFile contents response not captured");
}

// ---- safety caps ----
{
  const chainPages = () => {
    const root = folderJson("root-uuid", "ROOTCODE", "Root", {
      f1: folderItem("f1-uuid", "L1"),
    });
    const f1 = folderJson("f1-uuid", "F1000001", "L1", {
      f2: folderItem("f2-uuid", "L2"),
      v1: fileItem("v1", "l1.mp4"),
    });
    const f2 = folderJson("f2-uuid", "F2000001", "L2", {
      f3: folderItem("f3-uuid", "L3"),
      v2: fileItem("v2", "l2.mp4"),
    });
    const f3 = folderJson("f3-uuid", "F3000001", "L3", {
      v3: fileItem("v3", "l3.mp4"),
    });
    return [
      contentsResponse("ROOTCODE", 1, root),
      contentsResponse("f1-uuid", 1, f1),
      contentsResponse("f2-uuid", 1, f2),
      contentsResponse("f3-uuid", 1, f3),
    ];
  };

  const depth1 = await extractGoFile(makeDoc(chainPages()), { maxDepth: 1 });
  eq(
    "cap maxDepth=1: only L1 files included",
    depth1.map((i) => i.id),
    ["v1"],
  );

  const depth0 = await extractGoFile(makeDoc(chainPages()), { maxDepth: 0 });
  eq("cap maxDepth=0: root only", depth0.map((i) => i.id), []);

  const rootWithFiles = folderJson("root-uuid", "ROOTCODE", "Root", {
    v0: fileItem("v0", "root.mp4"),
    f1: folderItem("f1-uuid", "L1"),
  });
  const manyFolders = [
    contentsResponse("ROOTCODE", 1, rootWithFiles),
    contentsResponse("f1-uuid", 1, folderJson("f1-uuid", "F1000001", "L1", { v1: fileItem("v1", "1.mp4") })),
    contentsResponse("f2-uuid", 1, folderJson("f2-uuid", "F2000001", "L2", { v2: fileItem("v2", "2.mp4") })),
  ];
  const rootWithTwoFolders = folderJson("root-uuid", "ROOTCODE", "Root", {
    v0: fileItem("v0", "root.mp4"),
    f1: folderItem("f1-uuid", "L1"),
    f2: folderItem("f2-uuid", "L2"),
  });
  manyFolders[0] = contentsResponse("ROOTCODE", 1, rootWithTwoFolders);
  const folders1 = await extractGoFile(makeDoc(manyFolders), { maxFolders: 1 });
  eq("cap maxFolders=1: only first subfolder", folders1.map((i) => i.id), ["v0", "v1"]);

  const pages1 = await extractGoFile(makeDoc(manyFolders), { maxPages: 1 });
  eq("cap maxPages=1: only root page processed", pages1.map((i) => i.id), ["v0"]);

  const items1 = await extractGoFile(makeDoc(manyFolders), { maxItems: 1 });
  eq("cap maxItems=1", items1.map((i) => i.id), ["v0"]);
  const items2 = await extractGoFile(makeDoc(manyFolders), { maxItems: 2 });
  eq("cap maxItems=2", items2.map((i) => i.id), ["v0", "v1"]);

  // 暴走したデータでも上限で止まる（純粋関数）
  const endless: GoFileFolderPage[] = [];
  for (let p = 1; p <= 10; p += 1) {
    endless.push({
      contentId: "ROOTCODE",
      page: p,
      status: 200,
      json: folderJson("root-uuid", "ROOTCODE", "Root", {}, {
        meta: { page: p, totalPages: 10, hasNextPage: p < 10, totalCount: 100 },
      }) as never,
    });
  }
  const capped = buildGoFileItemsFromPages(endless, { maxPages: 3, rootCode: "ROOTCODE" });
  eq("cap maxPages stops runaway pages", capped.length, 0);
}

// ---- root identification by code / fallback ----
{
  const root = folderJson("root-uuid", "ROOTCODE", "Root", {
    fA: folderItem("fA-uuid", "A"),
    v1: fileItem("v1", "root.mp4"),
  });
  const a = folderJson("fA-uuid", "FA000001", "A", { v2: fileItem("v2", "a.mp4") });

  // サブフォルダのレスポンスが先頭に来ても、rootCode でルートを特定できる
  const items = buildGoFileItemsFromPages(
    toPages([
      contentsResponse("fA-uuid", 1, a),
      contentsResponse("ROOTCODE", 1, root),
    ]),
    { rootCode: "ROOTCODE" },
  );
  eq(
    "root code: resolves root even if subfolder response arrives first",
    items.map((i) => [i.id, i.folderPath]),
    [
      ["v1", undefined],
      ["v2", ["A"]],
    ],
  );

  // rootCode が UUID 表記でもコードのエイリアスで解決する
  const viaAlias = buildGoFileItemsFromPages(
    toPages([contentsResponse("ROOTCODE", 1, root), contentsResponse("fA-uuid", 1, a)]),
    { rootCode: "root-uuid" },
  );
  eq("root code: uuid alias resolves", viaAlias.length, 2);

  // rootCode 未指定なら先頭レスポンスのフォルダ
  const noCode = buildGoFileItemsFromPages(
    toPages([contentsResponse("ROOTCODE", 1, root), contentsResponse("fA-uuid", 1, a)]),
  );
  eq("root fallback: first response folder", noCode.map((i) => i.id), ["v1", "v2"]);
}

// ---- WebView injected script (crawl) ----
{
  type HarnessResponse = { status: number; body: string };

  interface Harness {
    fetch: (input: string, init?: { headers?: Record<string, string> }) => Promise<MockResponse>;
    posted: { type: string; url?: string; status?: number; body?: string; cookie?: string }[];
    requests: { url: string; headers: Record<string, string> }[];
  }

  interface MockResponse {
    url: string;
    status: number;
    ok: boolean;
    clone: () => { text: () => Promise<string> };
    text: () => Promise<string>;
  }

  function createHarness(
    route: (url: string) => HarnessResponse | "throw",
  ): Harness {
    const posted: Harness["posted"] = [];
    const requests: Harness["requests"] = [];

    const fakeFetch = async (
      input: string,
      init?: { headers?: Record<string, string> },
    ): Promise<MockResponse> => {
      const url = String(input);
      requests.push({ url, headers: { ...(init?.headers ?? {}) } });
      const result = route(url);
      if (result === "throw") throw new Error("network down");
      return {
        url,
        status: result.status,
        ok: result.status >= 200 && result.status < 300,
        clone: () => ({ text: async () => result.body }),
        text: async () => result.body,
      };
    };

    const fakeWindow = {
      fetch: fakeFetch,
      ReactNativeWebView: {
        postMessage: (data: string) => posted.push(JSON.parse(data)),
      },
    };
    const fakeDocument = { cookie: "accountToken=tok123; lang=ja" };
    const fakeLocation = { href: "https://gofile.io/d/ROOTCODE" };

    function FakeXHR(this: Record<string, unknown>) {
      void this;
    }
    FakeXHR.prototype.open = function () {};
    FakeXHR.prototype.setRequestHeader = function () {};
    FakeXHR.prototype.send = function () {};
    FakeXHR.prototype.addEventListener = function () {};

    const script = buildInjectedScript("api.gofile.io/contents/");
    const run = new Function(
      "window",
      "document",
      "location",
      "XMLHttpRequest",
      script,
    );
    run(fakeWindow, fakeDocument, fakeLocation, FakeXHR);

    return { fetch: fakeWindow.fetch, posted, requests };
  }

  async function waitForComplete(harness: Harness): Promise<boolean> {
    for (let i = 0; i < 400; i += 1) {
      if (harness.posted.some((m) => m.type === "complete")) return true;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return false;
  }

  function lowerHeaders(headers: Record<string, string>) {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) out[key.toLowerCase()] = value;
    return out;
  }

  const rootPage1 = folderJson(
    "root-uuid",
    "ROOTCODE",
    "Root",
    {
      v1: fileItem("v1", "root.mp4"),
      fA: folderItem("fA-uuid", "フォルダA"),
    },
    { meta: { page: 1, totalPages: 2, hasNextPage: true, totalCount: 3 } },
  );
  const rootPage2 = folderJson(
    "root-uuid",
    "ROOTCODE",
    "Root",
    { fB: folderItem("fB-uuid", "フォルダB") },
    { meta: { page: 2, totalPages: 2, hasNextPage: false } },
  );
  const subA1 = folderJson(
    "fA-uuid",
    "FA000001",
    "フォルダA",
    { v2: fileItem("v2", "a1.mp4") },
    { meta: { page: 1, totalPages: 2, hasNextPage: true, totalCount: 2 } },
  );
  const subA2 = folderJson(
    "fA-uuid",
    "FA000001",
    "フォルダA",
    { v3: fileItem("v3", "a2.mp4") },
    { meta: { page: 2, totalPages: 2, hasNextPage: false } },
  );
  const subB = folderJson("fB-uuid", "FB000001", "フォルダB", {
    fRoot: folderItem("root-uuid", "Root"), // 循環リンク
    v4: fileItem("v4", "b.mp4"),
  });

  {
    const harness = createHarness((url) => {
      const u = new URL(url);
      const page = u.searchParams.get("page") ?? "1";
      if (u.pathname.endsWith("/ROOTCODE")) {
        return { status: 200, body: JSON.stringify(page === "2" ? rootPage2 : rootPage1) };
      }
      if (u.pathname.endsWith("/fA-uuid")) {
        return { status: 200, body: JSON.stringify(page === "2" ? subA2 : subA1) };
      }
      if (u.pathname.endsWith("/fB-uuid")) {
        return { status: 200, body: JSON.stringify(subB) };
      }
      return { status: 404, body: "{}" };
    });

    const rootResponse = await harness.fetch(
      "https://api.gofile.io/contents/ROOTCODE?page=1&pageSize=100&sortField=name&sortDirection=1",
      {
        headers: {
          Authorization: "Bearer tok123",
          "X-Website-Token": "wt-abc",
          "X-BL": "ja-JP",
        },
      },
    );
    await rootResponse.clone().text();

    const completed = await waitForComplete(harness);
    ok("script: complete message sent", completed);

    const responses = harness.posted.filter((m) => m.type === "response");
    eq(
      "script: sends root page 1, root page 2, A page 1, A page 2, B page 1",
      responses.map((m) => {
        const u = new URL(m.url ?? "");
        return `${u.pathname.split("/").pop()}#${u.searchParams.get("page")}`;
      }),
      ["ROOTCODE#1", "ROOTCODE#2", "fA-uuid#1", "fA-uuid#2", "fB-uuid#1"],
    );
    eq(
      "script: responses carry document.cookie",
      responses.every((m) => m.cookie === "accountToken=tok123; lang=ja"),
      true,
    );

    // サブフォルダ取得は同じヘッダーで行い、ページ番号以外のクエリも引き継ぐ
    const subRequests = harness.requests.filter((r) => !r.url.includes("/ROOTCODE"));
    ok("script: subfolder requests were made", subRequests.length === 3);
    eq(
      "script: subfolder headers reuse root request headers",
      subRequests.every((r) => {
        const h = lowerHeaders(r.headers);
        return (
          h.authorization === "Bearer tok123" &&
          h["x-website-token"] === "wt-abc" &&
          h["x-bl"] === "ja-JP"
        );
      }),
      true,
    );
    eq(
      "script: subfolder query keeps pageSize/sort params",
      subRequests.map((r) => {
        const u = new URL(r.url);
        return [
          u.searchParams.get("pageSize"),
          u.searchParams.get("sortField"),
          u.searchParams.get("sortDirection"),
        ];
      }),
      [
        ["100", "name", "1"],
        ["100", "name", "1"],
        ["100", "name", "1"],
      ],
    );

    // ルートは1回しか取得しない（循環リンクで取り直さない）
    eq(
      "script: root contents requested once",
      harness.requests.filter((r) => {
        const u = new URL(r.url);
        return u.pathname.endsWith("/ROOTCODE") && u.searchParams.get("page") === "1";
      }).length,
      1,
    );
    eq(
      "script: cyclic root id is not fetched as a subfolder",
      harness.requests.some((r) => r.url.includes("/root-uuid")),
      false,
    );

    // スクリプトが送った応答をそのまま extractor に渡すとフォルダ付きで抽出できる
    const docResponses: CapturedResponse[] = responses.map((m) => ({
      url: m.url ?? "",
      status: m.status ?? 0,
      body: m.body ?? "",
    }));
    const items = await extractGoFile(
      makeDoc(docResponses, { token: "tok123" }),
    );
    eq(
      "script+extractor: items with folderPath",
      items.map((i) => [i.id, i.folderPath]),
      [
        ["v1", undefined],
        ["v2", ["フォルダA"]],
        ["v3", ["フォルダA"]],
        ["v4", ["フォルダB"]],
      ],
    );
  }

  // サブフォルダが 403 のときはそこで止め、complete を送る
  {
    const root = folderJson("root-uuid", "ROOTCODE", "Root", {
      fA: folderItem("fA-uuid", "A"),
      fB: folderItem("fB-uuid", "B"),
    });
    const harness = createHarness((url) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/ROOTCODE")) {
        return { status: 200, body: JSON.stringify(root) };
      }
      if (u.pathname.endsWith("/fA-uuid")) return { status: 403, body: "forbidden" };
      return { status: 200, body: JSON.stringify(folderJson("fB-uuid", "FB000001", "B", { v1: fileItem("v1", "1.mp4") })) };
    });

    const res = await harness.fetch("https://api.gofile.io/contents/ROOTCODE?page=1", {
      headers: { Authorization: "Bearer tok123" },
    });
    await res.clone().text();

    ok("script 403: complete still sent", await waitForComplete(harness));
    eq(
      "script 403: stops after the failed folder (does not fetch B)",
      harness.requests.some((r) => r.url.includes("/fB-uuid")),
      false,
    );
    const failure = harness.posted.find(
      (m) => m.type === "response" && m.status === 403,
    );
    ok("script 403: failure response is reported", failure !== undefined);

    const docResponses: CapturedResponse[] = harness.posted
      .filter((m) => m.type === "response")
      .map((m) => ({ url: m.url ?? "", status: m.status ?? 0, body: m.body ?? "" }));
    const err = await expectThrows("script 403: extractor throws", () =>
      extractGoFile(makeDoc(docResponses)),
    );
    ok(
      "script 403: extractor message names the folder",
      (err?.message ?? "").includes("フォルダ「A」") &&
        (err?.message ?? "").includes("HTTP 403"),
    );
  }

  // アクセス不可のサブフォルダは飛ばして次を取得する
  {
    const root = folderJson("root-uuid", "ROOTCODE", "Root", {
      fLocked: folderItem("fLocked-uuid", "ロック"),
      fOpen: folderItem("fOpen-uuid", "公開"),
    });
    const harness = createHarness((url) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/ROOTCODE")) return { status: 200, body: JSON.stringify(root) };
      if (u.pathname.endsWith("/fLocked-uuid")) {
        return {
          status: 200,
          body: JSON.stringify({
            status: "ok",
            data: { canAccess: false, id: "fLocked-uuid", type: "folder", name: "ロック", password: true },
            metadata: meta(),
          }),
        };
      }
      return {
        status: 200,
        body: JSON.stringify(folderJson("fOpen-uuid", "OPEN0001", "公開", { v1: fileItem("v1", "1.mp4") })),
      };
    });

    const res = await harness.fetch("https://api.gofile.io/contents/ROOTCODE?page=1", {
      headers: { Authorization: "Bearer tok123" },
    });
    await res.clone().text();

    ok("script locked: complete sent", await waitForComplete(harness));
    eq(
      "script locked: continues to the next folder",
      harness.requests.some((r) => r.url.includes("/fOpen-uuid")),
      true,
    );
  }

  // ルートがエラーステータス（200 + error-passwordRequired）なら追加取得しない
  {
    const lockedRoot = {
      status: "error-passwordRequired",
      data: { canAccess: false, id: "root-uuid", type: "folder", name: "Root", code: "ROOTCODE" },
    };
    const harness = createHarness(() => ({ status: 200, body: JSON.stringify(lockedRoot) }));
    const res = await harness.fetch("https://api.gofile.io/contents/ROOTCODE?page=1", {
      headers: { Authorization: "Bearer tok123" },
    });
    await res.clone().text();

    ok("script root error: complete sent", await waitForComplete(harness));
    eq("script root error: only the root response", harness.posted.filter((m) => m.type === "response").length, 1);
    eq("script root error: no follow-up requests", harness.requests.length, 1);
  }

  // サブフォルダの通信エラーも status 0 の応答として送る
  {
    const root = folderJson("root-uuid", "ROOTCODE", "Root", {
      fA: folderItem("fA-uuid", "A"),
    });
    const harness = createHarness((url) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/ROOTCODE")) return { status: 200, body: JSON.stringify(root) };
      return "throw";
    });
    const res = await harness.fetch("https://api.gofile.io/contents/ROOTCODE?page=1", {
      headers: { Authorization: "Bearer tok123" },
    });
    await res.clone().text();

    ok("script network error: complete sent", await waitForComplete(harness));
    const failed = harness.posted.find((m) => m.type === "response" && m.status === 0);
    ok("script network error: status 0 reported", failed !== undefined);
  }
}

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} gofile-folders test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} gofile-folders checks passed`);
