import { AdapterRegistry } from "@/engine/registry";
import { ScraperEngine } from "@/engine/engine";
import { registerAllAdapters } from "@/engine/adapters";
import { ReactNativeWebViewLoader } from "@/webview/ReactNativeWebViewLoader";

const registry = new AdapterRegistry();
registerAllAdapters(registry);

export const webViewLoader = new ReactNativeWebViewLoader();

export const engine = new ScraperEngine({
  registry,
  webViewLoader,
});
