import type { Snapshot } from "@mantaq/core";
import {
  type AddVideoContext,
  addVideoMachine,
  canRetry,
  isRunning,
  type VideoQuality,
} from "../machines/video/add-video-machine";
import { createVideoPort, type VideoPortOptions } from "./video-port";

export interface PickOptions {
  folderId: string;
  limit: number;
  /** In a browser: the videos among the files the person picked, in picked order. */
  files?: File[];
}

export type PickOutcome = "picked" | "nothingPicked" | "pickFailed";

interface QualityChoice {
  id: string;
  quality: VideoQuality;
}

export type AddVideo = ReturnType<typeof createAddVideo>;

/** The one add-video job of the app. Create it once, when the app starts. */
export function createAddVideo(options: VideoPortOptions) {
  const { host, marker, log } = options;
  const port = createVideoPort(options);
  const actor = addVideoMachine.create({ port });

  function tidy() {
    const snapshot = actor.snapshot();
    if (!isRunning(snapshot)) {
      marker.clear();
    }
    port.releaseAllBut(neededIds(snapshot));
  }

  const interruptedLastTime = marker.read();
  if (interruptedLastTime) {
    actor.send({ type: "MARKER_FOUND", payload: { video: interruptedLastTime } });
    marker.clear();
  }
  actor.on("change", { fn: tidy });

  return {
    actor,
    /** Reading long files takes a while; the videos show up once this answers. Send the photos of a mixed pick first. */
    async pick(request: PickOptions): Promise<PickOutcome> {
      const { folderId, limit, files } = request;
      actor.send({ type: "READING_STARTED", payload: { folderId } });
      const result = await host
        .pick({ limit, files })
        .finally(() => actor.send({ type: "READING_ENDED", payload: { folderId } }));
      if ("failure" in result) {
        log(`pick failed: ${result.failure}`);
        return "pickFailed";
      }
      const picked = result.items;
      if (picked.length === 0) {
        return "nothingPicked";
      }
      port.accept(picked);
      const videos = picked.map(({ id, name }) => ({ id, name, folderId }));
      actor.send({ type: "VIDEOS_PICKED", payload: { videos } });
      return "picked";
    },
    cancel: (id: string) => actor.send({ type: "CANCEL_PRESSED", payload: { id } }),
    retry: (id: string) => actor.send({ type: "RETRY_PRESSED", payload: { id } }),
    chooseQuality: (choice: QualityChoice) =>
      actor.send({ type: "QUALITY_PICKED", payload: choice }),
    /** Closes the list of ended videos. An interrupted one can then no longer be tried again. */
    dismissEnded: () => actor.send({ type: "DISMISS_PRESSED" }),
  };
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
