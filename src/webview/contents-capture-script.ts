/**
 * WebView に注入するページ内スクリプト。
 *
 * GoFile（api.gofile.io/contents/）向け:
 * - ページ自身が API を叩いたときの応答をそのままネイティブ側へ送る
 * - 続きのページ（metadata.hasNextPage）を同じヘッダー・Cookie で取得して送る
 * - サブフォルダがあれば幅優先で `GET /contents/<folderId>` を同じヘッダーで辿り、
 *   各フォルダのページもすべて送る（ページ内 fetch なので WebView の UA と
 *   X-Website-Token の組み合わせがそのまま通る）
 * - 最後に { type: "complete" } を送って終わりを知らせる
 *
 * 安全上限は抽出側（gofile-io extractor）の既定値と同じ。
 */
export function buildInjectedScript(needle: string): string {
  return `
(function () {
  var NEEDLE = ${JSON.stringify(needle)};
  var MAX_PAGES = 100;
  var MAX_FOLDERS = 100;
  var MAX_DEPTH = 5;

  var originalFetch = window.fetch;
  var started = false;
  var completed = false;
  var pagesFetched = 0;
  var foldersQueued = 0;
  var visited = {};
  var queue = [];

  function post(message) {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    } catch (e) {}
  }

  function send(url, status, body) {
    post({
      type: "response",
      url: String(url),
      status: status,
      body: body,
      cookie: document.cookie
    });
  }

  function complete() {
    if (completed) return;
    completed = true;
    post({ type: "complete" });
  }

  function toObject(h) {
    var o = {};
    try {
      new Headers(h).forEach(function (v, k) { o[k] = v; });
    } catch (e) {}
    return o;
  }

  function parseJson(body) {
    try {
      var json = JSON.parse(body);
      return json && typeof json === "object" ? json : null;
    } catch (e) {
      return null;
    }
  }

  function metaOf(json) {
    return json && json.metadata ? json.metadata : null;
  }

  // 子フォルダをキューに積む（循環・重複防止と深さ・数の上限つき）
  function collectFolders(json, depth) {
    if (!json || json.status !== "ok" || !json.data) return;
    if (json.data.canAccess === false) return;
    var children = json.data.children;
    if (!children || typeof children !== "object") return;
    var keys = Object.keys(children);
    for (var i = 0; i < keys.length; i++) {
      var child = children[keys[i]];
      if (!child || child.type !== "folder") continue;
      var id = child.id || child.code;
      if (!id || visited[id]) continue;
      visited[id] = true;
      if (depth <= MAX_DEPTH && foldersQueued < MAX_FOLDERS) {
        foldersQueued++;
        queue.push({ id: id, depth: depth });
      }
    }
  }

  function pageUrl(baseUrl, page) {
    var u = new URL(baseUrl, location.href);
    u.searchParams.set("page", String(page));
    return u.toString();
  }

  function folderUrl(baseUrl, folderId, page) {
    var u = new URL(baseUrl, location.href);
    var path = u.pathname;
    var marker = "/contents/";
    var index = path.lastIndexOf(marker);
    if (index !== -1) {
      u.pathname = path.slice(0, index + marker.length) + encodeURIComponent(folderId);
    }
    u.searchParams.set("page", String(page));
    return u.toString();
  }

  async function fetchAndSend(url, headers) {
    if (pagesFetched >= MAX_PAGES) {
      return { capped: true, ok: false, json: null, meta: null };
    }
    pagesFetched++;
    var res;
    try {
      res = await originalFetch.call(window, url, { headers: headers, credentials: "include" });
    } catch (e) {
      send(url, 0, "");
      return { capped: false, ok: false, json: null, meta: null };
    }
    var text = await res.text();
    send(res.url || url, res.status, text);
    var json = parseJson(text);
    return {
      capped: false,
      ok: res.status >= 200 && res.status < 300,
      json: json,
      meta: metaOf(json)
    };
  }

  async function crawl(rootUrl, headers, rootBody) {
    var rootJson = parseJson(rootBody);
    var rootMeta = metaOf(rootJson);

    // ルート自身への循環リンクで取り直さないよう、ルートの ID は訪問済みにしておく
    if (rootJson && rootJson.data) {
      if (rootJson.data.id) visited[rootJson.data.id] = true;
      if (rootJson.data.code) visited[rootJson.data.code] = true;
    }

    collectFolders(rootJson, 1);

    // ルートの残りのページ
    var currentPage = rootMeta && typeof rootMeta.page === "number" ? rootMeta.page : 1;
    var meta = rootMeta;
    while (meta && meta.hasNextPage) {
      if (pagesFetched >= MAX_PAGES) break;
      currentPage++;
      var r = await fetchAndSend(pageUrl(rootUrl, currentPage), headers);
      if (r.capped) break;
      if (!r.ok) return complete();
      collectFolders(r.json, 1);
      meta = r.meta;
      if (meta && typeof meta.page === "number") currentPage = meta.page;
    }

    // サブフォルダを幅優先で辿る
    while (queue.length > 0) {
      if (pagesFetched >= MAX_PAGES) break;
      var folder = queue.shift();
      var page = 1;
      while (true) {
        var f = await fetchAndSend(folderUrl(rootUrl, folder.id, page), headers);
        if (f.capped) return complete();
        if (!f.ok) return complete();
        // パスワード・アクセス不可のサブフォルダは中身を辿らず、抽出側でスキップする
        if (!f.json || f.json.status !== "ok") break;
        if (f.json.data && f.json.data.canAccess === false) break;
        collectFolders(f.json, folder.depth + 1);
        if (!f.meta || !f.meta.hasNextPage) break;
        page = (typeof f.meta.page === "number" ? f.meta.page : page) + 1;
        if (pagesFetched >= MAX_PAGES) return complete();
      }
    }

    complete();
  }

  function handleResponse(url, status, body, headers) {
    if (!url || String(url).indexOf(NEEDLE) === -1) return;
    if (started) return;
    started = true;

    send(url, status, body);

    if (status < 200 || status >= 300) {
      complete();
      return;
    }

    var json = parseJson(body);
    if (!json || json.status !== "ok") {
      complete();
      return;
    }

    crawl(String(url), headers || {}, body).catch(function () { complete(); });
  }

  window.fetch = function () {
    var args = arguments;
    var headers = {};
    try {
      var input = args[0];
      var init = args[1];
      if (typeof Request !== "undefined" && input instanceof Request) {
        headers = toObject(input.headers);
      } else if (init && init.headers) {
        headers = toObject(init.headers);
      }
    } catch (e) {}

    return originalFetch.apply(this, args).then(function (res) {
      try {
        res.clone().text().then(function (body) {
          handleResponse(res.url, res.status, body, headers);
        });
      } catch (e) {}
      return res;
    });
  };

  var originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__scrapeUrl = url;
    this.__scrapeHeaders = {};
    return originalOpen.apply(this, arguments);
  };

  var originalSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    try {
      if (this.__scrapeHeaders) this.__scrapeHeaders[name] = value;
    } catch (e) {}
    return originalSetHeader.apply(this, arguments);
  };

  var originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener("load", function () {
      try {
        handleResponse(
          this.responseURL || this.__scrapeUrl,
          this.status,
          this.responseText,
          this.__scrapeHeaders || {}
        );
      } catch (e) {}
    });
    return originalSend.apply(this, arguments);
  };
})();
true;
`;
}
