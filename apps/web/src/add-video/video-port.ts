import {
  checkRemux,
  COPY_ENCODER,
  type EncodeTarget,
  type EncodeVerdict,
  estimateBytes,
  fitsAsCopy,
  isVideoEncoderFailure,
  judgeEncode,
  looksCopyable,
  type PickedVideo,
  type PickedVideoItem,
  type ShrinkVideoArgs,
  type ShrinkVideoResult,
  VIDEO_PROFILES,
  type VideoEncoderFailure,
} from "@justus/core";
import type {
  AddVideoPort,
  SaveOptions,
  SaveResult,
  ShrinkOptions,
  ShrinkResult,
  ShrunkVideo,
  VideoQuality,
  VideoReason,
} from "../machines/video/add-video-machine";
import { ENCODER_REASONS } from "./failure-reasons";
import type { MarkedVideo } from "./kill-marker";
import type { VideoHost } from "./video-host";
import { offerSizes, planVideo, toShrinkArgs } from "./video-plan";

/** How long a cleanup waits for a cancelled job to stop before the next video starts anyway. */
export const CLEAN_UP_LIMIT_MS = 15_000;

export interface AlbumFile {
  folderId: string;
  /** Of the picked file. */
  sha256: string;
}

export interface AlbumEntry {
  id: string;
  folderId: string;
}

interface AlbumOptions {
  folderId: string;
}

export interface VideoPortOptions {
  host: VideoHost;
  /** Whether this file is already in the album, as far as this device knows. */
  isInAlbum(file: AlbumFile): boolean;
  /** Keeps a file that was deleted in this album, when the album was not told yet. */
  takeBackDelete(file: AlbumFile): void;
  /** Whether the person can still add to this album. */
  canAddTo(folderId: string): boolean;
  removeFromAlbum(entry: AlbumEntry): Promise<unknown>;
  wait(ms: number): Promise<void>;
  /** Names a save, so it can be cancelled. */
  createId(): string;
  /** Takes no file name and no album name. */
  log(message: string): void;
}

export interface VideoPort extends AddVideoPort {
  /** Keeps what the pick found out about each video. Call before the videos join the queue. */
  accept(items: PickedVideoItem[]): void;
  /** What tells later whether this video landed. */
  traceOf(id: string): Pick<MarkedVideo, "sha256" | "jobId">;
  /** Deletes the files of every picked video whose id is not in `ids`. */
  releaseAllBut(ids: ReadonlySet<string>): void;
}

/** Does the machine's work on one host. What to make of each video is decided by the core package. */
export function createVideoPort(options: VideoPortOptions): VideoPort {
  const { host } = options;
  const pickedById = new Map<string, PickedVideoItem>();
  const running = new Map<string, Promise<unknown>>();
  /** The name of the last save of each video. */
  const jobIds = new Map<string, string>();
  /** Videos picked before the same file went into the same album, which the album's list may not show yet. */
  const twinsOfAdded = new Set<string>();

  function findReadable(id: string): PickedVideo | undefined {
    const picked = pickedById.get(id);
    return picked && !isVideoEncoderFailure(picked) ? picked : undefined;
  }

  function noteTwins(added: PickedVideo, options: AlbumOptions) {
    for (const [id, other] of pickedById) {
      if (!isVideoEncoderFailure(other) && other.sha256 === added.sha256) {
        twinsOfAdded.add(`${options.folderId}/${id}`);
      }
    }
  }

  return {
    accept(picked) {
      for (const video of picked) {
        pickedById.set(video.id, video);
      }
    },
    traceOf(id) {
      const sha256 = findReadable(id)?.sha256;
      const jobId = jobIds.get(id);
      return {
        ...(sha256 === undefined ? {} : { sha256 }),
        ...(jobId === undefined ? {} : { jobId }),
      };
    },
    releaseAllBut(ids) {
      const unused = [...pickedById.keys()].filter((id) => !ids.has(id));
      for (const id of unused) {
        pickedById.delete(id);
        running.delete(id);
        jobIds.delete(id);
        host.encoder
          .releaseVideo({ id })
          .catch((error: unknown) => options.log(`release failed: ${String(error)}`));
      }
    },
    async check(video) {
      // The album may have been lost while the video was read, before it had a place in the queue.
      if (!options.canAddTo(video.folderId)) {
        return { reason: "addRightLost" };
      }
      const picked = pickedById.get(video.id);
      if (!picked) {
        return { reason: "cannotRead" };
      }
      if (isVideoEncoderFailure(picked)) {
        options.log(`cannot read: ${picked.error} ${picked.detail}`);
        return { reason: ENCODER_REASONS[picked.error] };
      }
      const { folderId } = video;
      const file = { folderId, sha256: picked.sha256 };
      const isTwin = twinsOfAdded.has(`${folderId}/${video.id}`);
      if (isTwin || options.isInAlbum(file)) {
        options.takeBackDelete(file);
        return { reason: "alreadyThere" };
      }
      const offer = offerSizes(picked);
      if ("reason" in offer) {
        return offer;
      }
      const isCopied = await canCopy(host, { picked, quality: "default" });
      if (!isCopied && !picked.canEncode.short720) {
        return { reason: "cannotEncode" };
      }
      const { sizes } = offer;
      const isHighCopied =
        sizes.high !== undefined && (await canCopy(host, { picked, quality: "high" }));
      return {
        sizes: {
          ...sizes,
          ...(isCopied ? { default: sizes.original } : {}),
          ...(isHighCopied ? { high: sizes.original } : {}),
        },
      };
    },
    shrink(request) {
      const picked = findReadable(request.video.id);
      if (!picked) {
        return Promise.resolve({ reason: "cannotRead" });
      }
      const work = shrinkPicked(options, { ...request, picked });
      running.set(picked.id, work);
      return work;
    },
    save(request) {
      const picked = findReadable(request.video.id);
      if (!picked) {
        return Promise.resolve({ reason: "cannotRead" });
      }
      const jobId = options.createId();
      jobIds.set(picked.id, jobId);
      const work = savePicked(options, { ...request, picked, jobId });
      running.set(picked.id, work);
      return work.then((result) => {
        if ("added" in result) {
          noteTwins(picked, request.video);
        }
        return result;
      });
    },
    async cleanUp(request) {
      const stopped = Promise.resolve(running.get(request.video.id)).then(
        () => true,
        () => true,
      );
      const isStopped = await Promise.race([
        stopped,
        options.wait(CLEAN_UP_LIMIT_MS).then(() => false),
      ]);
      if (!isStopped) {
        options.log("a cancelled video job did not stop in time");
      }
    },
  };
}

interface PickedQuality {
  picked: PickedVideo;
  quality: VideoQuality;
}

/** Whether to copy the picked file without encoding it again. Where the page cannot read the file, the phone's facts decide. */
async function canCopy(host: VideoHost, options: PickedQuality): Promise<boolean> {
  const profile = VIDEO_PROFILES[options.quality];
  const source = host.openSource(options.picked.id);
  if (!source) {
    return looksCopyable(options.picked, { profile });
  }
  const { action } = await checkRemux(source, { profile });
  return action === "remux";
}

interface ShrinkPickedOptions extends ShrinkOptions {
  picked: PickedVideo;
}

async function shrinkPicked(
  options: VideoPortOptions,
  request: ShrinkPickedOptions,
): Promise<ShrinkResult> {
  const { host } = options;
  const { picked, signal } = request;
  const stopListening = host.encoder.onVideoProgress(({ id, percent }) => {
    if (id === picked.id) {
      request.progress(percent / 100);
    }
  });
  function cancel() {
    host.encoder
      .cancelVideo({ id: picked.id })
      .catch((error: unknown) => options.log(`cancel failed: ${String(error)}`));
  }
  signal.addEventListener("abort", cancel);
  try {
    const copied = request.copy === "allowed" ? await copyPicked(host, request) : undefined;
    const result = copied ?? (await encodePicked(options, request));
    return "file" in result ? { file: await withPoster(host, result.file) } : result;
  } finally {
    signal.removeEventListener("abort", cancel);
    stopListening();
  }
}

async function withPoster(host: VideoHost, file: ShrunkVideo): Promise<ShrunkVideo> {
  const poster = await host.readPoster(file.posterPath);
  return poster === undefined ? file : { ...file, poster };
}

/** Undefined when the file must be encoded: it does not fit as it is, or the copy did not work out. */
async function copyPicked(
  host: VideoHost,
  request: ShrinkPickedOptions,
): Promise<ShrinkResult | undefined> {
  const { picked, quality, signal } = request;
  if (!(await canCopy(host, { picked, quality }))) {
    return undefined;
  }
  const target = planVideo(picked, { quality });
  const result = await runJob(host, {
    args: toShrinkArgs({ ...target, width: picked.width, height: picked.height }, copyOf(picked)),
    signal,
  });
  if (isVideoEncoderFailure(result)) {
    const isFinal = signal.aborted || result.error === "interrupted" || result.error === "no-space";
    return isFinal ? toShrinkResult(result) : undefined;
  }
  if (!fitsAsCopy(result.bytes, { sourceBytes: picked.bytes })) {
    return undefined;
  }
  return { file: { ...result, isCopy: true, encoder: COPY_ENCODER } };
}

function copyOf(picked: PickedVideo) {
  return { id: picked.id, mode: "remux" } as const;
}

async function encodePicked(
  options: VideoPortOptions,
  request: ShrinkPickedOptions,
): Promise<ShrinkResult> {
  let target = planVideo(request.picked, { quality: request.quality });
  for (let attempt = 1; ; attempt += 1) {
    const outcome = await encodeOnce(options, { ...request, target, attempt });
    if (!("lower" in outcome)) {
      return outcome;
    }
    target = outcome.lower;
  }
}

interface EncodeOnceOptions extends ShrinkPickedOptions {
  target: EncodeTarget;
  /** Counts from 1. */
  attempt: number;
}

/** `lower` is the target to try next when the copy came out too large. */
async function encodeOnce(
  options: VideoPortOptions,
  request: EncodeOnceOptions,
): Promise<ShrinkResult | { lower: EncodeTarget }> {
  const { picked, quality, signal, target, attempt } = request;
  const args = toShrinkArgs(target, { id: picked.id, mode: "encode" });
  const result = await runJob(options.host, { args, signal });
  if (isVideoEncoderFailure(result)) {
    return toShrinkResult(result);
  }
  const { bytes: sourceBytes, durationMs } = picked;
  const verdict = judgeEncode(
    { target, outputBytes: result.bytes, sourceBytes, durationMs, attempt },
    { profile: VIDEO_PROFILES[quality] },
  );
  if (verdict.action === "keep") {
    return { file: result };
  }
  const asked = estimateBytes(target, { durationMs });
  options.log(`copy too large: try ${attempt}, ${result.bytes} bytes, asked for ${asked}`);
  return verdict.action === "retry" ? { lower: verdict.target } : { reason: refusal(verdict) };
}

/** Picking the video again would end the same way, so the reason must not suggest it. */
function refusal(verdict: Extract<EncodeVerdict, { action: "refuse" }>): VideoReason {
  return verdict.reason === "too-big" ? "tooBig" : "cannotEncode";
}

interface JobOptions {
  args: ShrinkVideoArgs;
  signal: AbortSignal;
}

/** A job that is no longer wanted is not started: cancelling it would find nothing to stop. */
function runJob(host: VideoHost, options: JobOptions): Promise<ShrinkVideoResult> {
  if (options.signal.aborted) {
    return Promise.resolve({ error: "cancelled" });
  }
  return host.encoder.shrinkVideo(options.args);
}

function toShrinkResult(failure: VideoEncoderFailure): ShrinkResult {
  const reason = ENCODER_REASONS[failure.error];
  return reason === "interrupted" ? { interrupted: true } : { reason };
}

interface SavePickedOptions extends SaveOptions {
  picked: PickedVideo;
  jobId: string;
}

/** An entry that landed after the save was given up is taken out of the album again. */
async function savePicked(
  options: VideoPortOptions,
  request: SavePickedOptions,
): Promise<SaveResult> {
  const landed = await options.host.save(request);
  if ("reason" in landed) {
    // On a phone only the backend reads the finished file, so its refusal is the first word on a copy.
    const isRefusedCopy = request.file.isCopy === true && landed.reason === "cannotShrink";
    return isRefusedCopy ? { copyRefused: true } : landed;
  }
  if (!request.signal.aborted) {
    return { added: true };
  }
  await options.removeFromAlbum({ id: landed.id, folderId: request.video.folderId });
  return { reason: "cancelled" };
}
