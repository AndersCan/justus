import { foldersActor } from "../machines/folders-machine";
import { isOwnComputerOnline, onOwnComputersRead } from "../machines/own-computer/own-computers";
import { isOnMobileData, onNetworkSeen } from "../network/this-network";
import { reducedMotion } from "../views/page-transition";
import { mayFetchUnasked } from "./fetch-unasked";
import type { VideoBrowser } from "./open-video";

/** The page's own way to play and fetch a video. */
export function videoBrowser(page: () => Document): VideoBrowser {
  return {
    canPlayType: (format) => page().createElement("video").canPlayType(format),
    isMotionReduced: reducedMotion,
    fetchPart: (...request) => fetch(...request),
    mayFetchUnasked: (photo) =>
      mayFetchUnasked(photo, {
        isOnMobileData: isOnMobileData(),
        albums: foldersActor.snapshot().context.folders,
      }),
    onNetworkSeen,
    isOwnComputerOnline,
    onOwnComputersRead,
  };
}

/** A Linux computer plays H.264 only with packages the person installs; Android also names Linux. */
export function isLinuxComputer(userAgent: string): boolean {
  return userAgent.includes("Linux") && !userAgent.includes("Android");
}
