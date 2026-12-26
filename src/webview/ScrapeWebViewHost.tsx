import { useEffect, useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import type {
  ReactNativeWebViewLoader,
  WebViewJob,
} from "./ReactNativeWebViewLoader";
import { buildInjectedScript } from "./contents-capture-script";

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
