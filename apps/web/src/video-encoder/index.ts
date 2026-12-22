import type { VideoEncoder } from "@justus/core";
import { createVideoEncoder, type VideoEncoderOptions } from "./create-video-encoder";
import { readStagedFile } from "./jobs/output-store";
import { keepScreenAwake } from "./screen-wake";
import { removeVideoLeftovers } from "./jobs/video-leftovers";

const getRoot = () => navigator.storage.getDirectory();

/** The encoder of browsers and the desktop app. Nothing is downloaded before the first pick. */
export function browserVideoEncoder(
  options: Pick<VideoEncoderOptions, "chooseFiles">,
): VideoEncoder {
  return createVideoEncoder({
    chooseFiles: options.chooseFiles,
    startWorker: () =>
      new Worker(new URL("./video-worker.ts", import.meta.url), { type: "module" }),
    keepScreenAwake: () => keepScreenAwake({ wakeLock: navigator.wakeLock, page: document }),
  });
}

/** A `path` or `posterPath` as a file on disk, ready to be sent as a stream. */
export function openVideoFile(path: string): Promise<File> {
  return readStagedFile({ getRoot, path });
}

/** Call when the app starts. */
export function clearVideoLeftovers(): Promise<void> {
  return removeVideoLeftovers({ getRoot, locks: navigator.locks });
}
