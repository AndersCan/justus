import type { Snapshot } from "@mantaq/core";
import {
  type AddVideoContext,
  canRetry,
  isRunning,
  qualityOf,
  type VideoOutcome,
  type VideoQuality,
  type VideoReason,
  type VideoRef,
  type VideoSizes,
} from "../machines/video/add-video-machine";

/** What one video is doing. */
export type VideoRowState =
  /** Behind the photos that are being added. */
  | "waitingForPhotos"
  /** Behind another video. */
  | "waiting"
  | "checking"
  | "shrinking"
  | "saving"
  | "added"
  | "notAdded";

/** Everything a screen needs to show one picked video. */
export interface VideoRow {
  id: string;
  name: string;
  folderId: string;
  state: VideoRowState;
  /** How far the shrink has got, a whole number from 0 to 100; 100 once it is saved. */
  percent: number;
  /** Estimated bytes of each quality. Unset until the video is checked, and once it has ended. */
  sizes: VideoSizes | undefined;
  /** Whether the person can choose High now: from the pick on, until a check finds that it is no option. */
  canChooseHigh: boolean;
  /** The estimated size of the High copy, set when only that rules High out. */
  highTooLarge: number | undefined;
  /** The chosen quality. */
  quality: VideoQuality;
  canCancel: boolean;
  canRetry: boolean;
  /** Its picture as an image address: from the save on, and only in a browser. */
  poster: string | undefined;
  /** Set when the state is "notAdded". */
  reason: VideoReason | undefined;
}

/** Whether nothing more happens to it unless the person asks. */
export function hasEnded(row: Pick<VideoRow, "state">): boolean {
  return row.state === "added" || row.state === "notAdded";
}

/** One row per video: first those that have ended, then the running one, then those that wait. */
export function videoRowsOf(snapshot: Snapshot<AddVideoContext>): VideoRow[] {
  const { outcomes, waiting } = snapshot.context;
  const firstState = firstWaitingState(snapshot);
  return [
    ...outcomes.map(endedRow),
    ...runningRows(snapshot),
    ...waiting.map(
      (video, place): VideoRow => ({
        ...emptyRow(video),
        state: place === 0 ? firstState : "waiting",
        canChooseHigh: video.highTooLarge === undefined,
        highTooLarge: video.highTooLarge,
        quality: qualityOf(video),
        canCancel: true,
      }),
    ),
  ];
}

/** A video that starts again after a quality switch waits for no other one, so its row says what comes next. */
function firstWaitingState(snapshot: Snapshot<AddVideoContext>): VideoRowState {
  if (snapshot.path[0] === "waitingForPhotos") {
    return "waitingForPhotos";
  }
  const { current, waiting } = snapshot.context;
  const startsAgain = !isRunning(snapshot) && current?.id === waiting[0]?.id;
  return startsAgain ? "checking" : "waiting";
}

function emptyRow(video: VideoRef) {
  return {
    id: video.id,
    name: video.name,
    folderId: video.folderId,
    percent: 0,
    sizes: undefined,
    canChooseHigh: false,
    highTooLarge: undefined,
    quality: "default",
    canCancel: false,
    canRetry: false,
    poster: undefined,
    reason: undefined,
  } satisfies Omit<VideoRow, "state">;
}

function endedRow(outcome: VideoOutcome): VideoRow {
  const row = emptyRow(outcome.video);
  if (outcome.added) {
    return { ...row, state: "added", percent: 100, poster: outcome.poster };
  }
  return { ...row, state: "notAdded", canRetry: canRetry(outcome), reason: outcome.reason };
}

function runningRows(snapshot: Snapshot<AddVideoContext>): VideoRow[] {
  const { current, progress, sizes, temp } = snapshot.context;
  if (!current || !isRunning(snapshot)) {
    return [];
  }
  const state = runningState(snapshot.path[0]);
  const quality = qualityOf(current);
  const highTooLarge = sizes ? sizes.highTooLarge : current.highTooLarge;
  const isHighPossible = sizes ? sizes.high !== undefined : highTooLarge === undefined;
  const isFallback = quality === "high" && temp?.quality === "default";
  return [
    {
      ...emptyRow(current),
      state,
      percent: state === "saving" ? 100 : Math.round(progress * 100),
      sizes,
      canChooseHigh: !isFallback && isHighPossible,
      highTooLarge,
      quality: isFallback ? "default" : quality,
      poster: temp?.poster,
      canCancel: true,
    },
  ];
}

function runningState(name: string | undefined): VideoRowState {
  return name === "shrinking" || name === "saving" ? name : "checking";
}
