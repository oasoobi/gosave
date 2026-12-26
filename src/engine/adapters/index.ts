import type { AdapterRegistry } from "../registry";
import type { ScraperAdapter } from "../types";

import { gigafileInAdapter } from "./gigafile-in";
import { gofileAsiaAdapter } from "./gofile-asia";
import { gofileBarAdapter } from "./gofile-bar";
import { gofileBzAdapter } from "./gofile-bz";
import { gofileCasaAdapter } from "./gofile-casa";
import { gofileEarthAdapter } from "./gofile-earth";
import { gofileEmailAdapter } from "./gofile-email";
import { gofileFooAdapter } from "./gofile-foo";
import { gofileGardenAdapter } from "./gofile-garden";
import { gofileGuruAdapter } from "./gofile-guru";
import { gofileHostAdapter } from "./gofile-host";
import { gofileIdAdapter } from "./gofile-id";
import { gofileIoAdapter } from "./gofile-io";
import { gofileLtdAdapter } from "./gofile-ltd";
import { gofilePlAdapter } from "./gofile-pl";
import { gofilePwAdapter } from "./gofile-pw";
import { gofileSurfAdapter } from "./gofile-surf";
import { gofileWorksAdapter } from "./gofile-works";
import { gogofileLolAdapter } from "./gogofile-lol";
import { gofileTeamAdapter } from "./gofile-team";
import { megafileInkAdapter } from "./megafile-ink";
import { metafileSbsAdapter } from "./metafile-sbs";
import { mofileFitAdapter } from "./mofile-fit";
import { onefileStoreAdapter } from "./onefile-store";
import { twfilesComAdapter } from "./twfiles-com";
import { twitterfileComAdapter } from "./twitterfile-com";
import { gofileGroupAdapter } from "./gofile-group";
import { gofilePicruresAdapter } from "./gofile-pictures";
import { gofileCeoAdapter } from "./gofile-ceo";
import { tweetplayComAdapter } from "./tweetplay-com";
import { doughfileLolAdapter } from "./doughfile-lol";
import { gofileHomesAdapter } from "./gofile-homes";
import { gofilePressAdapter } from "./gofile-press";
import { videotwimgxComAdapter } from "./video-twimgx-com";
import { twimgcdnvideyMeAdapter } from "./cdn-videy-me";
import { gofileMovAdapter } from "./gofile-mov";
import { twimgfileComAdapter } from "./twimgfile-com";
import { gofileFyiAdapter } from "./gofile-fyi";
import { duofileJpNetAdapter } from "./jp-net";
import { video1twimgimageComAdapter } from "./video-twimg1-com";
import { videoTwimgJpAdapter } from "./video-twimg-jp";
import { videoTwimgVideoJpAdapter } from "./video-twimg-video-jp";
import { gofileMenAdapter } from "./gofile-men";
import { cdnTwimgAlbumAdapter } from "./cdn-twimg-album";
import { gogofileCfdAdapter } from "./gogofile-cfd";
import { videoTwimgFilmComAdapter } from "./video-twimg-film-com";
import { videoMvfileComAdapter } from "./video-mvfile-com";
import { videoTwlmgJpAdapter } from "./video-twlmg-jp";
import { cdnTwimgjpComAdapter } from "./cdn-twimgjp-com";
import { ecloudAdapter } from "./ecloud";
import { linkexAdapter } from "./linkex";
import { xFxtwitterAdapter } from "./x-fxtwitter";

export const allAdapters: ScraperAdapter[] = [
  gigafileInAdapter,
  gofileAsiaAdapter,
  gofileBarAdapter,
  gofileBzAdapter,
  gofileCasaAdapter,
  gofileEarthAdapter,
  gofileEmailAdapter,
  gofileFooAdapter,
  gofileGardenAdapter,
  gofileGuruAdapter,
  gofileHostAdapter,
  gofileIdAdapter,
  gofileIoAdapter,
  gofileLtdAdapter,
  gofilePlAdapter,
  gofilePwAdapter,
  gofileSurfAdapter,
  gofileWorksAdapter,
  gogofileLolAdapter,
  gofileTeamAdapter,
  megafileInkAdapter,
  metafileSbsAdapter,
  mofileFitAdapter,
  onefileStoreAdapter,
  twfilesComAdapter,
  twitterfileComAdapter,
  gofileGroupAdapter,
  gofilePicruresAdapter,
  gofileCeoAdapter,
  tweetplayComAdapter,
  doughfileLolAdapter,
  gofileHomesAdapter,
  gofilePressAdapter,
  videotwimgxComAdapter,
  twimgcdnvideyMeAdapter,
  gofileMovAdapter,
  twimgfileComAdapter,
  gofileFyiAdapter,
  duofileJpNetAdapter,
  video1twimgimageComAdapter,
  videoTwimgJpAdapter,
  videoTwimgVideoJpAdapter,
  gofileMenAdapter,
  cdnTwimgAlbumAdapter,
  gogofileCfdAdapter,
  videoTwimgFilmComAdapter,
  videoMvfileComAdapter,
  videoTwlmgJpAdapter,
  cdnTwimgjpComAdapter,
  ecloudAdapter,
  linkexAdapter,
  xFxtwitterAdapter
];

export function registerAllAdapters(registry: AdapterRegistry): void {
  for (const adapter of allAdapters) {
    registry.register(adapter);
  }
}
