import { type Either, ErrorCode, type InvokeEnvelope } from "@ekrooh/bare/core";
import {
  justusMediaEvents,
  type ShrinkVideoArgs,
  type ShrinkVideoResult,
  type VideoIdArgs,
} from "@justus/core";

/** A failed call as far as this file reads it. */
export interface CallError {
  code: string;
}

export interface PhoneCalls {
  invoke<Result>(
    envelope: InvokeEnvelope<string, Record<string, unknown>, Result>,
  ): Promise<Either<CallError, Result>>;
  wait(ms: number): Promise<void>;
}

/** Between two tries to reach the phone. */
const TRY_AGAIN_MS = 1000;

/**
 * Starts and stops the phone's shrinks. A job runs on when the page loses its connection, so the page
 * asks for the same video again: the phone takes up the job that runs, or starts it anew when it has
 * ended meanwhile. Only the person ends the wait.
 */
export function createPhoneJobs(calls: PhoneCalls) {
  const { media } = justusMediaEvents;
  let asked: { id: string; isStopped: boolean } | undefined;
  /** Ends when the phone has let go of every stopped job. Until then it would refuse the next one. */
  let isFree: Promise<unknown> = Promise.resolve();

  async function stop(args: VideoIdArgs): Promise<void> {
    for (;;) {
      const [failure] = await calls.invoke(media.cancelVideo(args));
      if (failure?.code !== ErrorCode.TRANSPORT_ERROR && failure?.code !== ErrorCode.TIMEOUT) {
        return;
      }
      await calls.wait(TRY_AGAIN_MS);
    }
  }

  return {
    async shrink(args: ShrinkVideoArgs): Promise<ShrinkVideoResult> {
      const job = { id: args.id, isStopped: false };
      asked = job;
      await isFree;
      while (!job.isStopped) {
        const [failure, result] = await calls.invoke(media.shrinkVideo(args));
        if (result) {
          return result;
        }
        const code = codeOf(failure);
        if (code !== ErrorCode.TRANSPORT_ERROR) {
          return { error: "failed", detail: code };
        }
        await calls.wait(TRY_AGAIN_MS);
      }
      return { error: "cancelled" };
    },
    async stop(args: VideoIdArgs): Promise<void> {
      if (asked?.id === args.id) {
        asked.isStopped = true;
      }
      const stopped = stop(args);
      isFree = Promise.all([isFree, stopped]);
      await stopped;
    },
  };
}

export function codeOf(failure: Either<CallError, unknown>[0]): string {
  return failure?.code ?? "no answer";
}
