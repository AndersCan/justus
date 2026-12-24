import { invokeEvent, type EventSpec, type InvokeEnvelope } from "@ekrooh/bare/core";
import type {
  PickedVideoItem,
  PickVideosArgs,
  PickVideosResult,
  ShrinkVideoArgs,
  ShrinkVideoResult,
  VideoEncoderFailure,
  VideoIdArgs,
} from "./video-encoder";

/** One file the native host picked or captured, staged where the worklet may
 * import it (`photos.add(path)`); `name` is the original display name.
 *
 * A host that can encode images also stages the copies the album shares: then
 * `path` is the display copy, `thumb` the thumbnail and `original` the picked
 * file (never shared). Without `thumb`, `path` is the original itself. */
export type PickedMedia = {
  path: string;
  name?: string;
  thumb?: string;
  original?: string;
  takenAt?: string;
};

/** What `media.pickMany` answers with. */
export type PickManyResult = {
  items: PickedMedia[];
  /** Photos picked that this phone could not prepare. */
  skipped?: number;
};

export type PickMediaArgs = {
  /** Most photos and videos together that one pick may return. */
  limit: number;
  /** A host that must copy a picked video answers `too-long` for a longer one before it copies. */
  maxDurationMs?: number;
  /** Show no videos in the picker. */
  photosOnly?: boolean;
};

export type PickedMediaItem =
  | ({ kind: "photo" } & PickedMedia)
  | ({ kind: "video" } & PickedVideoItem);

/** What `media.pickMedia` answers with. */
export type PickMediaResult = {
  /** In picked order. Empty when the person closed the picker. */
  items: PickedMediaItem[];
  /** Photos picked that this phone could not prepare. */
  skipped?: number;
  /** Photos and videos picked past the limit, on a phone whose picker does not stop at it. */
  leftOut?: number;
};

/** Pickers wait on the user; give them as long as ekrooh's `vendor.media`. */
const MEDIA_TIMEOUT_MS = 300_000;

/** After the pick the phone copies up to 50 videos, and downloads those that are only in the cloud. */
const PICK_VIDEOS_TIMEOUT_MS = 3_600_000;

/** A phone answers an interrupted shrink when the app is in front again, which can be the next
 * morning. The person can cancel any time. */
const SHRINK_TIMEOUT_MS = 86_400_000;

/** Pushed by the host while a video shrinks; the payload is a `VideoProgress`. */
export const VIDEO_PROGRESS_EVENT = "media.videoProgress";

/** Most photos one pick may return (each is staged on the device first). */
export const MAX_PICK = 50;

/**
 * `justus.media` — host-only pick/capture that hands back staged file paths.
 * The worklet registers a stub (no handlers) so the router delegates the
 * invoke to the native host. Ekrooh's own `vendor.media` answers with a
 * mounted URL only and picks one item; Justus needs paths, and many of them.
 * Without a `hostTimeoutMs` the router gives up on the phone after 30 seconds.
 */
export const mediaSpecs = {
  pickMany: {
    pluginId: "justus.media",
    name: "media.pickMany",
    args: {} as { kind?: "image" | "video"; limit?: number },
    result: {} as { items: PickedMedia[] },
    hostTimeoutMs: MEDIA_TIMEOUT_MS,
  },
  pickMedia: {
    pluginId: "justus.media",
    name: "media.pickMedia",
    args: {} as PickMediaArgs,
    result: {} as PickMediaResult | VideoEncoderFailure,
    hostTimeoutMs: PICK_VIDEOS_TIMEOUT_MS,
  },
  capture: {
    pluginId: "justus.media",
    name: "media.capture",
    args: {} as { kind?: "image" | "video" },
    result: {} as PickedMedia,
    hostTimeoutMs: MEDIA_TIMEOUT_MS,
  },
  pickVideos: {
    pluginId: "justus.media",
    name: "media.pickVideos",
    args: {} as PickVideosArgs,
    result: {} as PickVideosResult,
    hostTimeoutMs: PICK_VIDEOS_TIMEOUT_MS,
  },
  shrinkVideo: {
    pluginId: "justus.media",
    name: "media.shrinkVideo",
    args: {} as ShrinkVideoArgs,
    result: {} as ShrinkVideoResult,
    hostTimeoutMs: SHRINK_TIMEOUT_MS,
  },
  cancelVideo: {
    pluginId: "justus.media",
    name: "media.cancelVideo",
    args: {} as VideoIdArgs,
    result: undefined as void,
  },
  releaseVideo: {
    pluginId: "justus.media",
    name: "media.releaseVideo",
    args: {} as VideoIdArgs,
    result: undefined as void,
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const justusMediaEvents = {
  media: {
    pickMany(
      limit = MAX_PICK,
    ): InvokeEnvelope<
      "media.pickMany",
      { kind?: "image" | "video"; limit?: number },
      PickManyResult
    > {
      return invokeEvent(mediaSpecs.pickMany, { kind: "image", limit }, null, MEDIA_TIMEOUT_MS);
    },
    /** The system picker with photos and videos together. A phone still reading an earlier pick answers `busy`. */
    pickMedia(
      args: PickMediaArgs,
    ): InvokeEnvelope<"media.pickMedia", PickMediaArgs, PickMediaResult | VideoEncoderFailure> {
      return invokeEvent(mediaSpecs.pickMedia, args, null, PICK_VIDEOS_TIMEOUT_MS);
    },
    capture(): InvokeEnvelope<"media.capture", { kind?: "image" | "video" }, PickedMedia> {
      return invokeEvent(mediaSpecs.capture, { kind: "image" }, null, MEDIA_TIMEOUT_MS);
    },
    pickVideos(
      args: PickVideosArgs,
    ): InvokeEnvelope<"media.pickVideos", PickVideosArgs, PickVideosResult> {
      return invokeEvent(mediaSpecs.pickVideos, args, null, PICK_VIDEOS_TIMEOUT_MS);
    },
    shrinkVideo(
      args: ShrinkVideoArgs,
    ): InvokeEnvelope<"media.shrinkVideo", ShrinkVideoArgs, ShrinkVideoResult> {
      return invokeEvent(mediaSpecs.shrinkVideo, args, null, SHRINK_TIMEOUT_MS);
    },
    cancelVideo(args: VideoIdArgs): InvokeEnvelope<"media.cancelVideo", VideoIdArgs, void> {
      return invokeEvent(mediaSpecs.cancelVideo, args);
    },
    releaseVideo(args: VideoIdArgs): InvokeEnvelope<"media.releaseVideo", VideoIdArgs, void> {
      return invokeEvent(mediaSpecs.releaseVideo, args);
    },
  },
};
