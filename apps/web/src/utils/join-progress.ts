import { hasEnded, type VideoRow } from "../add-video/video-rows";
import type { AddBatch } from "../machines/photo-add-machine";

interface JoinOptions {
  /** The photos added to these albums, when there are any. */
  batch: AddBatch | undefined;
  /** The videos added to these albums. */
  videos: readonly VideoRow[];
}

/** One look at everything being added: the photos as one row, then a row per video. */
export interface JoinedProgress {
  /** Which one is being added now, of how many. Undefined once all have ended. */
  count: { current: number; total: number } | undefined;
  /** The one row that closes everything that was added; a row that failed closes by itself. */
  closer: "photos" | { videoId: string } | undefined;
}

export function joinProgress(options: JoinOptions): JoinedProgress {
  const { batch, videos } = options;
  const ended = videos.filter(hasEnded).length;
  const total = (batch?.total ?? 0) + videos.length;
  const done = (batch?.running ? batch.done : (batch?.total ?? 0)) + ended;
  const isBusy = batch?.running === true || ended < videos.length;
  const lastAdded = videos.findLast((video) => video.state === "added");
  return {
    count: isBusy ? { current: Math.min(done + 1, total), total } : undefined,
    closer: lastAdded ? { videoId: lastAdded.id } : arePhotosAdded(batch) ? "photos" : undefined,
  };
}

/** All of them went in, or were there already. */
export function arePhotosAdded(batch: AddBatch | undefined): boolean {
  return batch !== undefined && !batch.running && batch.failed.length === 0;
}
