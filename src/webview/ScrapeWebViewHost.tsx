import { useEffect, useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import type {
  ReactNativeWebViewLoader,
  WebViewJob,
} from "./ReactNativeWebViewLoader";

/** ページの fetch / XHR の応答のうち、対象URLのものだけをRN側に送る。
 *  contents API の metadata.hasNextPage が true の間は、残りのページも取得して送る */
function buildInjectedScript(needle: string): string {
  return `
(function () {
  var NEEDLE = ${JSON.stringify(needle)};
  var MAX_PAGES = 50;
  var originalFetch = window.fetch;
  var started = {};

  function send(url, status, body) {
    if (!url || String(url).indexOf(NEEDLE) === -1) return;
    window.ReactNativeWebView.postMessage(
      JSON.stringify({
        type: "response",
        url: String(url),
        status: status,
        body: body,
        cookie: document.cookie
      })
    );
  }

  function toObject(h) {
    var o = {};
    try {
      new Headers(h).forEach(function (v, k) { o[k] = v; });
    } catch (e) {}
    return o;
  }

  function parseMeta(body) {
    try {
      var json = JSON.parse(body);
      return json && json.metadata ? json.metadata : null;
    } catch (e) {
      return null;
    }
  }

  // 1ページ目の応答を受けたら、残りのページを同じ条件で取得して送る
  async function fetchRemaining(url, headers, firstBody) {
    var meta = parseMeta(firstBody);
    var guard = 0;
    while (meta && meta.hasNextPage && guard++ < MAX_PAGES) {
      var next = new URL(url, location.href);
      next.searchParams.set("page", String(meta.page + 1));
      var res = await originalFetch.call(window, next.toString(), {
        headers: headers,
        credentials: "include"
      });
      var text = await res.text();
      send(next.toString(), res.status, text);
      if (!res.ok) break;
      meta = parseMeta(text);
    }
  }

  function handleResponse(url, status, body, headers) {
    send(url, status, body);
    if (!url || String(url).indexOf(NEEDLE) === -1) return;
    if (status < 200 || status >= 300) return;

    var meta = parseMeta(body);
    // 1ページ目からだけ追いかける(サイト自身が取った2ページ目以降では始めない)
    if (!meta || meta.page !== 1 || !meta.hasNextPage) return;

    var u = new URL(String(url), location.href);
    u.searchParams.delete("page");
    var key = u.toString();
    if (started[key]) return;
    started[key] = true;

    fetchRemaining(String(url), headers, body).catch(function () {});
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

export function ScrapeWebViewHost({
  loader,
}: {
  loader: ReactNativeWebViewLoader;
}) {
  const [job, setJob] = useState<WebViewJob | null>(null);

  useEffect(() => loader.subscribe(setJob), [loader]);

  if (!job) return null;

  return (
    <View className="absolute h-px w-px opacity-0" pointerEvents="none">
      <WebView
        key={job.id}
        source={{ uri: job.url }}
        originWhitelist={["https://*"]}
        javaScriptEnabled
        domStorageEnabled
        injectedJavaScriptBeforeContentLoaded={buildInjectedScript(
          job.captureUrlIncludes,
        )}
        onMessage={(event) =>
          loader.handleMessage(job.id, event.nativeEvent.data)
        }
        onError={(event) =>
          loader.handleError(job.id, event.nativeEvent.description)
        }
        onHttpError={(event) =>
          loader.handleError(
            job.id,
            `WebView HTTP error: ${event.nativeEvent.statusCode}`,
          )
        }
      />
    </View>
  );
}
