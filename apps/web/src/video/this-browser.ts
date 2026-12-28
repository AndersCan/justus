import { reducedMotion } from "../views/page-transition";
import type { VideoBrowser } from "./open-video";

/** The page's own way to play and fetch a video. */
export function videoBrowser(page: () => Document): VideoBrowser {
  return {
    canPlayType: (format) => page().createElement("video").canPlayType(format),
    isMotionReduced: reducedMotion,
    fetchPart: (...request) => fetch(...request),
  };
}

/** A Linux computer plays H.264 only with packages the person installs; Android also names Linux. */
export function isLinuxComputer(userAgent: string): boolean {
  return userAgent.includes("Linux") && !userAgent.includes("Android");
}
