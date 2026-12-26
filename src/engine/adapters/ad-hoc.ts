import { createClipsPageAdapter } from "@/engine/adapters/clips-page";
import { createEarthPageAdapter } from "@/engine/adapters/earth-page";
import { createEcloudAdapter } from "@/engine/adapters/ecloud";
import { createFmPageAdapter } from "@/engine/adapters/fm-page";
import { createLandPageAdapter } from "@/engine/adapters/land-page";
import { createMakerPageAdapter } from "@/engine/adapters/maker-page";
import type { ScraperAdapter } from "@/engine/types";

/** 未対応サイトを、利用者が形式を選んで試すためのアダプタ生成 */

export type AdapterKind =
  | "land-page"
  | "maker-page"
  | "earth-page"
  | "clips-page"
  | "fm-page"
  | "ecloud";

export const ADAPTER_KINDS: { kind: AdapterKind; label: string }[] = [
  { kind: "land-page", label: "Land Page（getInfo API）" },
  { kind: "maker-page", label: "Maker Page（MAKER_PAGE）" },
  { kind: "earth-page", label: "Earth Page（CFG）" },
  { kind: "clips-page", label: "Clips Page（モバイル clips）" },
  { kind: "fm-page", label: "FM Page（/go/ リンク一覧）" },
  { kind: "ecloud", label: "Ecloud（共有リンク）" },
];

/** 既存アダプタで使われている Land Page の API ホスト */
export const KNOWN_LAND_PAGE_API_BASES = [
  "https://mpnxcr.gofile.mov",
  "https://rwzugqnp.fun800.click",
];

export interface AdHocOptions {
  /** land-page のとき必須 */
  apiBase?: string;
}

export function createAdapterByKind(
  kind: AdapterKind,
  rawHostname: string,
  options: AdHocOptions = {},
): ScraperAdapter {
  const hostname = rawHostname.replace(/^www\./, "");
  const name = hostname.replace(/\./g, "-");

  switch (kind) {
    case "land-page": {
      if (!options.apiBase) {
        throw new Error("land-page には apiBase が必要です");
      }
      return createLandPageAdapter({
        hostname,
        name,
        apiBase: options.apiBase,
        domain: hostname,
      });
    }
    case "maker-page":
      return createMakerPageAdapter({ hostname, name });
    case "earth-page":
      return createEarthPageAdapter({ hostname, name });
    case "clips-page":
      return createClipsPageAdapter({ hostname, name });
    case "fm-page":
      return createFmPageAdapter({ hostname, name });
    case "ecloud":
      return createEcloudAdapter({ hostname, name });
  }
}
