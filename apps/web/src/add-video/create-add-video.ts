import { isVideoEncoderFailure, type PickedVideoItem } from "@justus/core";
import type { Snapshot } from "@mantaq/core";
import {
  type AddVideoContext,
  addVideoMachine,
  canRetry,
  isRunning,
  type VideoQuality,
  type VideoRef,
} from "../machines/video/add-video-machine";
import type { KillMarker, MarkedVideo } from "./kill-marker";
import { highTooLargeOf } from "./video-plan";
import { type AlbumFile, createVideoPort, type VideoPortOptions } from "./video-port";

export interface PickOptions {
  folderId: string;
  limit: number;
  /** In a browser: the videos among the files the person picked, in picked order. */
  files?: File[];
  /** On a phone: the batches another app shared. */
  shared?: string[];
}

export type PickOutcome = "picked" | "nothingPicked" | "pickFailed";

/** Videos already read, waiting for the person to choose their album. */
export interface ReadVideos {
  items: PickedVideoItem[];
}

export interface PlaceOptions extends ReadVideos {
  folderId: string;
}

interface QualityChoice {
  id: string;
  quality: VideoQuality;
}

export interface AddVideoOptions extends VideoPortOptions {
  marker: KillMarker;
  /** Every photo and video of the albums. Rejects when they cannot be read. */
  readAlbums(): Promise<AlbumFile[]>;
  /** Stops the save with this name, or removes its video when that landed just before. */
  cancelAddVideo(jobId: string): Promise<unknown>;
}

export type AddVideo = ReturnType<typeof createAddVideo>;

/** The one add-video job of the app. Create it once, when the app starts. */
export function createAddVideo(options: AddVideoOptions) {
  const { host, marker, log } = options;
  const port = createVideoPort(options);
  const actor = addVideoMachine.create({ port });

  function tidy() {
    const snapshot = actor.snapshot();
    marker.write(
      unfinished(snapshot).map(({ id, name, folderId }) => ({
        id,
        name,
        folderId,
        ...port.traceOf(id),
      })),
    );
    port.releaseAllBut(neededIds(snapshot));
  }

  /** Names the videos a closed page did not add. One that landed as the page closed is in its album, and gets no word. */
  async function reportClosed(videos: MarkedVideo[]) {
    const files = await options.readAlbums();
    for (const { sha256, jobId, ...video } of videos) {
      if (files.some((file) => file.folderId === video.folderId && file.sha256 === sha256)) {
        continue;
      }
      if (jobId !== undefined) {
        // On a phone the save can outlive the page. Nothing may land once the person has read that it did not.
        await options.cancelAddVideo(jobId);
      }
      actor.send({ type: "MARKER_FOUND", payload: { video } });
    }
  }

  actor.on("change", { fn: tidy });
  void marker.reportClosed(reportClosed);

  /** Says on this album's page that a pick is being read, until it answers. */
  function whileReading<T>(folderId: string, pick: () => Promise<T>): Promise<T> {
    actor.send({ type: "READING_STARTED", payload: { folderId } });
    return pick().finally(() => actor.send({ type: "READING_ENDED", payload: { folderId } }));
  }

  async function read(request: PickOptions): Promise<ReadVideos | Exclude<PickOutcome, "picked">> {
    const { folderId, ...pick } = request;
    const result = await whileReading(folderId, () => host.pick(pick));
    if ("failure" in result) {
      log(`pick failed: ${result.failure}`);
      return "pickFailed";
    }
    return result.items.length === 0 ? "nothingPicked" : { items: result.items };
  }

  /** Adds videos the phone read with the photos of one pick. */
  function place(chosen: PlaceOptions): void {
    const { folderId, items } = chosen;
    port.accept(items);
    const videos = items.map((item) => toRef(item, { folderId }));
    actor.send({ type: "VIDEOS_PICKED", payload: { videos } });
  }

  return {
    actor,
    /** Reading long files takes a while; the videos show up once this answers. Send the photos of a mixed pick first. */
    async pick(request: PickOptions): Promise<PickOutcome> {
      const result = await read(request);
      if (typeof result === "string") {
        return result;
      }
      place({ folderId: request.folderId, items: result.items });
      return "picked";
    },
    whileReading,
    place,
    cancel: (id: string) => actor.send({ type: "CANCEL_PRESSED", payload: { id } }),
    retry: (id: string) => actor.send({ type: "RETRY_PRESSED", payload: { id } }),
    chooseQuality: (choice: QualityChoice) =>
      actor.send({ type: "QUALITY_PICKED", payload: choice }),
    /** Closes an ended video. An interrupted one can then no longer be tried again. */
    dismiss: (id: string) => actor.send({ type: "DISMISS_PRESSED", payload: { id } }),
  };
}

function toRef(item: PickedVideoItem, options: Pick<VideoRef, "folderId">): VideoRef {
  const { id, name } = item;
  const { folderId } = options;
  const highTooLarge = isVideoEncoderFailure(item) ? undefined : highTooLargeOf(item);
  return { id, name, folderId, ...(highTooLarge === undefined ? {} : { highTooLarge }) };
}

/** Videos that are lost when the app closes now, the running one first. */
function unfinished(snapshot: Snapshot<AddVideoContext>): VideoRef[] {
  const { current, waiting } = snapshot.context;
  return current && isRunning(snapshot) ? [current, ...waiting] : waiting;
}

/** Videos whose picked file is still needed: those that wait, the one that runs, and those that can be tried again. */
function neededIds(snapshot: Snapshot<AddVideoContext>): Set<string> {
  const { current, waiting, outcomes } = snapshot.context;
  const ids = new Set(waiting.map((video) => video.id));
  if (current) {
    ids.add(current.id);
  }
  for (const outcome of outcomes) {
    if (canRetry(outcome)) {
      ids.add(outcome.video.id);
    }
  }
  return ids;
}
