import { type Either, ErrorCode, type InvokeEnvelope } from "@ekrooh/bare/core";
import {
  type AddVideoArgs,
  isVideoEncoderFailure,
  justusMediaEvents,
  VIDEO_LIMITS,
  type VideoProgress,
} from "@justus/core";
import { saveReason } from "./failure-reasons";
import type { LandedSave, SaveRequest, VideoHost } from "./video-host";

/** A failed call as far as this file reads it. */
interface CallError {
  code: string;
}

/** The backend's two calls for videos. */
export interface VideoAlbumCalls {
  addVideo(args: AddVideoArgs): Promise<Either<CallError, { id: string }>>;
  /** Answers `cancelled: false` when the video is already in the album, or never got there. */
  cancelAddVideo(jobId: string): Promise<Either<CallError, { cancelled: boolean }>>;
}

export interface PhoneHostOptions {
  invoke<Result>(
    envelope: InvokeEnvelope<string, Record<string, unknown>, Result>,
  ): Promise<Either<CallError, Result>>;
  album: VideoAlbumCalls;
  /** The phone reports progress as events on the page. */
  page: Pick<EventTarget, "addEventListener" | "removeEventListener">;
}

/** Fired on the page by the Android and iOS apps, with a `VideoProgress` as its detail. */
export const PHONE_PROGRESS_EVENT = "justus:videoProgress";

/** Picks and shrinks in the phone app around the page; the backend reads the files from disk. */
export function createPhoneHost(options: PhoneHostOptions): VideoHost {
  const { media } = justusMediaEvents;
  return {
    async pick(request) {
      const { limit, shared } = request;
      const [failure, result] = await options.invoke(
        media.pickVideos({
          limit,
          maxDurationMs: VIDEO_LIMITS.durationMs,
          ...(shared ? { shared } : {}),
        }),
      );
      if (!result) {
        return { failure: codeOf(failure) };
      }
      // A phone still reading an earlier pick answers `busy` without items.
      return isVideoEncoderFailure(result) ? { failure: result.error } : result;
    },
    rateControl: "loose",
    encoder: {
      async shrinkVideo(args) {
        const [failure, result] = await options.invoke(media.shrinkVideo(args));
        if (result) {
          return result;
        }
        const code = codeOf(failure);
        // A phone drops the page's connection while the app is away. That says nothing about the video.
        const error = code === ErrorCode.TRANSPORT_ERROR ? "interrupted" : "failed";
        return { error, detail: code };
      },
      async cancelVideo(args) {
        await options.invoke(media.cancelVideo(args));
      },
      async releaseVideo(args) {
        await options.invoke(media.releaseVideo(args));
      },
      onVideoProgress(listener) {
        function onEvent(event: Event) {
          const progress = "detail" in event ? parseProgress(event.detail) : undefined;
          if (progress) {
            listener(progress);
          }
        }
        options.page.addEventListener(PHONE_PROGRESS_EVENT, onEvent);
        return () => options.page.removeEventListener(PHONE_PROGRESS_EVENT, onEvent);
      },
    },
    // The page cannot read a phone's file, so what the phone reported at the pick decides whether to copy it.
    openSource: () => undefined,
    readPoster: () => Promise.resolve(undefined),
    save: (request) => saveFromDisk(options, request),
  };
}

function codeOf(failure: Either<CallError, unknown>[0]): string {
  return failure?.code ?? "no answer";
}

function parseProgress(detail: unknown): VideoProgress | undefined {
  if (!(detail instanceof Object)) {
    return undefined;
  }
  const { id, percent } = Object.fromEntries(Object.entries(detail));
  return typeof id === "string" && typeof percent === "number" ? { id, percent } : undefined;
}

async function saveFromDisk(options: PhoneHostOptions, request: SaveRequest): Promise<LandedSave> {
  const { album } = options;
  const { video, picked, file, quality, signal, jobId } = request;
  if (signal.aborted) {
    return { reason: "cancelled" };
  }
  // Too late to stop it: the add then answers with its id, and the caller removes it.
  function cancel() {
    void album.cancelAddVideo(jobId);
  }
  signal.addEventListener("abort", cancel);
  const [failure, added] = await album
    .addVideo({
      path: file.path,
      poster: file.posterPath,
      quality,
      name: picked.name,
      sha256: picked.sha256,
      size: picked.bytes,
      folderId: video.folderId,
      jobId,
      codec: picked.codec,
      ...(picked.takenAt === undefined ? {} : { takenAt: picked.takenAt }),
      ...(file.encoder === undefined ? {} : { encoder: file.encoder }),
    })
    .finally(() => signal.removeEventListener("abort", cancel));
  if (added) {
    return { id: added.id };
  }
  const reason = saveReason(failure?.code);
  if (reason === "writeFailed") {
    // The answer may only be late. Nothing may land once the person has read that it failed.
    await album.cancelAddVideo(jobId);
  }
  return { reason };
}
