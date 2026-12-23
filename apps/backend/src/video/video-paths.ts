import { RENDITION_EXT } from "@justus/core";
import { errCode, type P2pLog } from "../p2p-log";
import type { Drive } from "../ports/drive-store.ts";

export const VIDEO_EXT = ".mp4";

export interface VideoPaths {
  video: string;
  poster: string;
}

/** Where the two files of a video are in an album drive. */
export function videoPathsOf(id: string, ext = VIDEO_EXT): VideoPaths {
  return { video: `/photos/${id}${ext}`, poster: `/thumbs/${id}${RENDITION_EXT}` };
}

interface EraseOptions {
  id: string;
  /** Of the shared file, for a photo; a video's when unset. */
  ext?: string;
  log: P2pLog;
}

/** Deletes a video's (or with `ext` a photo's) bytes and entries, whichever there are. False when a step failed. */
export async function eraseVideo(drive: Drive, options: EraseOptions): Promise<boolean> {
  const { video, poster } = videoPathsOf(options.id, options.ext);
  // An entry goes even when its bytes could not be cleared.
  const steps = [
    () => drive.clear(video),
    () => drive.del(video),
    () => drive.clear(poster),
    () => drive.del(poster),
  ];
  let isErased = true;
  for (const step of steps) {
    try {
      await step();
    } catch (thrown: unknown) {
      isErased = false;
      options.log("error", { where: "video.erase", err: errCode(thrown) });
    }
  }
  return isErased;
}
