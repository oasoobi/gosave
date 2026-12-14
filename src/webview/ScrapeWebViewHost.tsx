import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";
import type {
  ReactNativeWebViewLoader,
  WebViewJob,
} from "./ReactNativeWebViewLoader";

/** ページの fetch / XHR の応答のうち、対象URLのものだけをRN側に送る */
function buildInjectedScript(needle: string): string {
  return `
(function () {
  var NEEDLE = ${JSON.stringify(needle)};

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

  var originalFetch = window.fetch;
  window.fetch = function () {
    return originalFetch.apply(this, arguments).then(function (res) {
      try {
        res.clone().text().then(function (body) {
          send(res.url, res.status, body);
        });
      } catch (e) {}
      return res;
    });
  };

  var originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__scrapeUrl = url;
    return originalOpen.apply(this, arguments);
  };

  var originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener("load", function () {
      try {
        send(this.responseURL || this.__scrapeUrl, this.status, this.responseText);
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
    <View style={styles.hidden} pointerEvents="none">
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

const styles = StyleSheet.create({
  hidden: {
    position: "absolute",
    width: 1,
    height: 1,
    opacity: 0,
  },
});
