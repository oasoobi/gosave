import { createLandPageAdapter } from "@/engine/adapters/land-page";

export const gofileHostAdapter = createLandPageAdapter({
  hostname: "gofile.host",
  name: "gofile-host",
  apiBase: "https://mpnxcr.gofile.mov",
  domain: "gofile.host",
});
