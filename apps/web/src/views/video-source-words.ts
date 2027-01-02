import type { Photo } from "@justus/core";
import type { TemplateResult } from "lit-html";
import { t } from "../copy/copy";
import type { AlbumOnComputer } from "../machines/own-computer/album-on-computer";
import { isHeldHere, isHolderConnected } from "../utils/video-words";

/** What the player says about a video that does not come, by who can have it: phones, and the person's computers. */

type SourcePhoto = Pick<Photo, "holders" | "mine" | "original">;

interface SourceOptions {
  /** The person's computers and the video's album, furthest first. */
  onComputers: readonly AlbumOnComputer[];
}

/** The computer that is off and had the whole album when it was last connected. */
function lastHadIt(options: SourceOptions): string | undefined {
  const found = options.onComputers.find(({ computer, kind }) => {
    return !computer.isOnline && kind === "had";
  });
  return found?.computer.name;
}

/** Whether the computer is connected and saves the album: of one that is off there nobody waits for a video. */
function isSavingNow({ computer, kind }: AlbumOnComputer): boolean {
  return computer.isOnline && kind !== "off";
}

/** The video should come, and hardly does. Only a computer that lacks some of the album may not have the video either. */
export function slowWords(photo: SourcePhoto, options: SourceOptions): TemplateResult {
  const online = options.onComputers.filter(isSavingNow);
  const [furthest] = online;
  // Originals that a computer does not keep are never videos.
  const isElsewhere = isHeldHere(photo) || isHolderConnected(photo);
  if (furthest === undefined) return t("lightbox.video_slow");
  const isReachable = isElsewhere || furthest.kind === "has";
  if (isReachable) return t("lightbox.video_slow");
  const { computer, kind, photosLeft } = furthest;
  return kind === "left"
    ? t("lightbox.video_slow_left", { name: computer.name, n: photosLeft })
    : t("lightbox.video_slow_unsure");
}

/** The name of the only other person whose phone has the video. */
function onlyHolder(photo: Pick<Photo, "holders">): string {
  const { holders } = photo;
  const known = holders?.kind === "inAlbum" ? [...holders.others, ...holders.quiet] : [];
  const [only] = known;
  return known.length === 1 ? only.name : "";
}

/** The video stopped. Names who it waits for, when that is one phone or a computer that had it. */
export function waitingWords(photo: SourcePhoto, options: SourceOptions): TemplateResult {
  const isComputerOnline = options.onComputers.some(isSavingNow);
  if (isComputerOnline && !isHolderConnected(photo)) return slowWords(photo, options);
  const computer = lastHadIt(options);
  if (computer !== undefined) return t("lightbox.video_waiting_computer");
  const holder = onlyHolder(photo);
  if (holder !== "") return t("lightbox.video_waiting_name", { name: `${holder}'s` });
  return t("lightbox.video_waiting");
}
