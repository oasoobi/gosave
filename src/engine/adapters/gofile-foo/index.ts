import { createLandPageAdapter } from "@/engine/adapters/land-page";

export const gofileFooAdapter = createLandPageAdapter({
  hostname: "gofile.foo",
  name: "gofile-foo",
  apiBase: "https://mpnxcr.gofile.mov",
  domain: "gofile.foo",
});
