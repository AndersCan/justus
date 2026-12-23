import type { CoreError } from "@ekrooh/bare/core";
import { createCancelSwitch, type CancelSwitch } from "./cancel-switch.ts";
import { refuse, refuseThrown, toCoreError } from "./video-refusal.ts";

/** Landed adds whose cancel may still be on its way. */
const REMEMBERED_JOBS = 32;

/** Where a finished add put its video. */
export interface LandedVideo {
  id: string;
  folderId?: string;
}

export interface VideoJob {
  jobId?: string;
  cancelSwitch?: CancelSwitch;
  /** True for a copy from another album: one that landed before its cancel arrived stays. */
  isCopy?: boolean;
}

export type VideoWork<Added extends LandedVideo> = (
  cancelSwitch: CancelSwitch,
) => Promise<[CoreError, null] | [null, Added]>;

export interface VideoJobs {
  /** Runs an add under its name, from the first byte received until its video is in the album. */
  run<Added extends LandedVideo>(
    job: VideoJob,
    work: VideoWork<Added>,
  ): Promise<[CoreError, null] | [null, Added]>;
  /** Stops the add, or removes the video when it landed just before. False when there is nothing to stop or remove. */
  cancel(jobId: string): Promise<boolean>;
}

export interface VideoJobsDeps {
  /** Deletes a video that landed before its cancel arrived. False when it could not. */
  remove(video: LandedVideo): Promise<boolean>;
}

interface KnownJob {
  cancelSwitch: CancelSwitch;
  /** The video once it is in the album; undefined when the add ended without one. */
  landed: Promise<LandedVideo | undefined>;
}

/** The video adds under way and just finished, by the name their caller gave them. */
export function createVideoJobs(deps: VideoJobsDeps): VideoJobs {
  const known = new Map<string, KnownJob>();
  const landedIds: string[] = [];

  /** Drops the job that landed longest ago. One still running is kept: it can be stopped yet. */
  function rememberLanded(jobId: string) {
    landedIds.push(jobId);
    if (landedIds.length > REMEMBERED_JOBS) {
      known.delete(landedIds.shift() ?? "");
    }
  }

  return {
    async run(job, work) {
      const { jobId, cancelSwitch = createCancelSwitch(), isCopy = false } = job;
      if (jobId !== undefined && known.has(jobId)) {
        return [toCoreError(refuse("bad-request", { detail: "jobId" })), null];
      }
      const result = work(cancelSwitch).catch((thrown: unknown): [CoreError, null] => [
        toCoreError(refuseThrown(thrown)),
        null,
      ]);
      if (jobId !== undefined) {
        known.set(jobId, {
          cancelSwitch,
          landed: result.then(([, added]) => (isCopy ? undefined : (added ?? undefined))),
        });
      }
      const answer = await result;
      const isOver = isCopy || answer[0] !== null;
      if (jobId !== undefined && isOver) {
        known.delete(jobId);
      } else if (jobId !== undefined) {
        rememberLanded(jobId);
      }
      return answer;
    },
    async cancel(jobId) {
      const job = known.get(jobId);
      if (!job) {
        return false;
      }
      if (job.cancelSwitch.cancel()) {
        return true;
      }
      const video = await job.landed;
      known.delete(jobId);
      return video !== undefined && deps.remove(video);
    },
  };
}
