import type { CoreError } from "@ekrooh/bare/core";
import type { AddedVideo } from "./add-video";
import { addVideoFiles, type AddVideoFilesDeps, type VideoRequest } from "./add-video-files";
import { refuse, refuseThrown, toCoreError } from "./video-refusal";

export type VideoJobDeps = Omit<AddVideoFilesDeps, "isCancelled">;

export interface VideoJobs {
  add(request: VideoRequest, deps: VideoJobDeps): Promise<[CoreError, null] | [null, AddedVideo]>;
  /** False when no such add is under way: it never started, or it has already ended. */
  cancel(jobId: string): boolean;
}

/** The video adds under way, by the name their caller gave them. */
export function createVideoJobs(): VideoJobs {
  const running = new Map<string, { isCancelled: boolean }>();
  return {
    async add(request, deps) {
      const { jobId } = request;
      if (jobId !== undefined && running.has(jobId)) {
        return [toCoreError(refuse("bad-request", { detail: "jobId" })), null];
      }
      const job = { isCancelled: false };
      if (jobId !== undefined) {
        running.set(jobId, job);
      }
      const isCancelled = () => job.isCancelled || request.isCancelled?.() === true;
      try {
        return await addVideoFiles(request, { ...deps, isCancelled });
      } catch (thrown: unknown) {
        return [toCoreError(refuseThrown(thrown)), null];
      } finally {
        if (jobId !== undefined) {
          running.delete(jobId);
        }
      }
    },
    cancel(jobId) {
      const job = running.get(jobId);
      if (!job) {
        return false;
      }
      job.isCancelled = true;
      return true;
    },
  };
}
