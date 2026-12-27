import { invokeEvent, type EventSpec, type InvokeEnvelope } from "@ekrooh/bare/core";
import type {
  PickedVideoItem,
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
  /** Set when `originals` was asked for: `path` is the picked file unchanged, and there is no `original`.
   * `thumb` is then missing for a photo the phone cannot open. */
  untouched?: true;
};

export type PickMediaArgs = {
  /** Most photos and videos together that one pick may return. */
  limit: number;
  /** Show no videos in the picker. */
  photosOnly?: boolean;
  /** Hand photos over as they were picked, for an album that holds originals. Videos are as always. */
  originals?: true;
};

export type TakeSharedVideosArgs = {
  batches: string[];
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
  /** With `originals`: photos over 100,000,000 bytes, which were not taken. */
  tooLarge?: number;
  /** With `originals`: photos not taken because the phone would have had under 64 MB left. */
  noSpace?: number;
};

/** Pickers wait on the user; give them as long as ekrooh's `vendor.media`. */
const MEDIA_TIMEOUT_MS = 300_000;

/** After the pick the phone copies up to `MAX_PICK` videos, and downloads those that are only in the cloud. */
const READ_VIDEOS_TIMEOUT_MS = 3_600_000;

/** A phone answers an interrupted shrink when the app is in front again, which can be the next
 * morning. The person can cancel any time. */
const SHRINK_TIMEOUT_MS = 86_400_000;

/** Pushed by the host while a video shrinks; the payload is a `VideoProgress`. */
export const VIDEO_PROGRESS_EVENT = "media.videoProgress";

/** Most photos and videos one pick or one share may hold (each is staged on the device first). */
export const MAX_PICK = 200;

/**
 * `justus.media` — host-only pick/capture that hands back staged file paths.
 * The worklet registers a stub (no handlers) so the router delegates the
 * invoke to the native host. Ekrooh's own `vendor.media` answers with a
 * mounted URL only and picks one item; Justus needs paths, and many of them.
 * Without a `hostTimeoutMs` the router gives up on the phone after 30 seconds.
 */
export const mediaSpecs = {
  pickMedia: {
    pluginId: "justus.media",
    name: "media.pickMedia",
    args: {} as PickMediaArgs,
    result: {} as PickMediaResult | VideoEncoderFailure,
    hostTimeoutMs: READ_VIDEOS_TIMEOUT_MS,
  },
  capture: {
    pluginId: "justus.media",
    name: "media.capture",
    args: {} as { kind?: "image" | "video" },
    result: {} as PickedMedia,
    hostTimeoutMs: MEDIA_TIMEOUT_MS,
  },
  takeSharedVideos: {
    pluginId: "justus.media",
    name: "media.takeSharedVideos",
    args: {} as TakeSharedVideosArgs,
    result: {} as PickVideosResult,
    hostTimeoutMs: READ_VIDEOS_TIMEOUT_MS,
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
    /** The system picker with photos and videos together. A phone still reading an earlier pick answers `busy`. */
    pickMedia(
      args: PickMediaArgs,
    ): InvokeEnvelope<"media.pickMedia", PickMediaArgs, PickMediaResult | VideoEncoderFailure> {
      return invokeEvent(mediaSpecs.pickMedia, args, null, READ_VIDEOS_TIMEOUT_MS);
    },
    capture(): InvokeEnvelope<"media.capture", { kind?: "image" | "video" }, PickedMedia> {
      return invokeEvent(mediaSpecs.capture, { kind: "image" }, null, MEDIA_TIMEOUT_MS);
    },
    /** Takes the videos of these shared batches out of the inbox. */
    takeSharedVideos(
      args: TakeSharedVideosArgs,
    ): InvokeEnvelope<"media.takeSharedVideos", TakeSharedVideosArgs, PickVideosResult> {
      return invokeEvent(mediaSpecs.takeSharedVideos, args, null, READ_VIDEOS_TIMEOUT_MS);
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
