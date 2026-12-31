import type { AppPage } from "../machines/router-machine";

/** The bottom tabs, left to right. */
export type NavRoute = "gallery" | "sharing" | "peers" | "settings";

export const NAV_ORDER: readonly NavRoute[] = ["gallery", "sharing", "peers", "settings"];

/** Sub-pages that light up their section's nav item. */
const NAV_SECTION: Partial<Record<AppPage["route"], NavRoute>> = {
  mine: "gallery",
  photoAlbums: "gallery",
  photoAlbum: "gallery",
  sharingJoin: "sharing",
  album: "gallery",
  help: "settings",
  comparePhoto: "settings",
  logs: "settings",
  storage: "settings",
  computers: "settings",
  welcome: "gallery",
};

/** The tab a page belongs to: the item it lights up in the bottom bar. */
export function sectionOf(page: AppPage | undefined): string | undefined {
  return page ? (NAV_SECTION[page.route] ?? page.route) : undefined;
}
