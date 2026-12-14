import { createLandPageAdapter } from "@/engine/adapters/land-page";

export const gofilePressAdapter = createLandPageAdapter({
  hostname: "gofile.press",
  name: "gofile-press",
  apiBase: "https://mpnxcr.gofile.mov",
  domain: "gofile.press",
});
