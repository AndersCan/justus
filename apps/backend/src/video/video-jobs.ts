import type { CoreError } from "@ekrooh/bare/core";
import type { AddedVideo } from "./add-video.ts";
import { addVideoFiles, type AddVideoFilesDeps, type VideoRequest } from "./add-video-files.ts";
import { createCancelSwitch, type CancelSwitch } from "./cancel-switch.ts";
import { refuse, refuseThrown, toCoreError } from "./video-refusal.ts";

export type VideoJobDeps = Omit<AddVideoFilesDeps, "cancelSwitch">;

export interface VideoJobs {
  add(request: VideoRequest, deps: VideoJobDeps): Promise<[CoreError, null] | [null, AddedVideo]>;
  /** False when no such add is under way: it never started, or the video is already in the album. */
  cancel(jobId: string): boolean;
}

/** The video adds under way, by the name their caller gave them. */
export function createVideoJobs(): VideoJobs {
  const running = new Map<string, CancelSwitch>();
  return {
    async add(request, deps) {
      const { jobId } = request;
      if (jobId !== undefined && running.has(jobId)) {
        return [toCoreError(refuse("bad-request", { detail: "jobId" })), null];
      }
      const cancelSwitch = request.cancelSwitch ?? createCancelSwitch();
      if (jobId !== undefined) {
        running.set(jobId, cancelSwitch);
      }
      try {
        return await addVideoFiles(request, { ...deps, cancelSwitch });
      } catch (thrown: unknown) {
        return [toCoreError(refuseThrown(thrown)), null];
      } finally {
        if (jobId !== undefined) {
          running.delete(jobId);
        }
      }
    },
    cancel(jobId) {
      return running.get(jobId)?.cancel() ?? false;
    },
  };
}
