import type { VideoEncoder } from "@justus/core";
import { createVideoEncoder, type VideoEncoderOptions } from "./create-video-encoder";
import { createOutputStore, readStagedFile } from "./jobs/output-store";
import { removeWhenFree } from "./jobs/remove-when-free";
import { sessionLockName } from "./jobs/session-folder";
import { keepScreenAwake } from "./screen-wake";
import { removeVideoLeftovers } from "./jobs/video-leftovers";

const getRoot = () => navigator.storage.getDirectory();
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The encoder of browsers and the desktop app. Nothing is downloaded before the first pick. */
export function browserVideoEncoder(
  options: Pick<VideoEncoderOptions, "chooseFiles">,
): VideoEncoder {
  // The session outlives its worker, so finished files stay usable after a crash.
  const sessionId = crypto.randomUUID();
  const estimate = () => navigator.storage.estimate();
  const store = createOutputStore({ getRoot, sessionId, estimate });
  let isHeld = false;
  return createVideoEncoder({
    chooseFiles: options.chooseFiles,
    startWorker() {
      if (!isHeld) {
        isHeld = true;
        holdSession(sessionId);
      }
      return new Worker(new URL("./video-worker.ts", import.meta.url), {
        type: "module",
        name: sessionId,
      });
    },
    removeFiles: (id) => removeWhenFree(() => store.remove(id), { wait }),
    keepScreenAwake: () => keepScreenAwake({ wakeLock: navigator.wakeLock, page: document }),
  });
}

/** Never let go: the lock tells other tabs that this session's files are in use. */
function holdSession(sessionId: string): void {
  void navigator.locks.request(sessionLockName(sessionId), () => new Promise<never>(() => {}));
}

/** A `path` or `posterPath` as a file on disk, ready to be sent as a stream. */
export function openVideoFile(path: string): Promise<File> {
  return readStagedFile({ getRoot, path });
}

/** Call when the app starts. */
export function clearVideoLeftovers(): Promise<void> {
  return removeVideoLeftovers({ getRoot, locks: navigator.locks });
}
