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
  maxCopyBytes,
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
import { offerSizes, planVideo, toShrinkArgs, withoutLargeHigh } from "./video-plan";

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
      // A quality switch stopped the last save: the album's list may still show the entry it took out again.
      const wasSaving = jobIds.has(video.id);
      if (isTwin || (!wasSaving && options.isInAlbum(file))) {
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
        sizes: withoutLargeHigh({
          ...sizes,
          ...(isCopied ? { default: sizes.original } : {}),
          ...(isHighCopied ? { high: sizes.original } : {}),
        }),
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
      const quality = request.file.quality ?? request.quality;
      const work = savePicked(options, { ...request, quality, picked, jobId });
      running.set(picked.id, work);
      return work.then((result) => {
        if ("added" in result) {
          noteTwins(picked, request.video);
        }
        return result;
      });
    },
    async cleanUp(video) {
      const stopped = Promise.resolve(running.get(video.id)).then(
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

/** One encode: what to ask for, and which quality it counts as. */
interface EncodeStep {
  target: EncodeTarget;
  quality: VideoQuality;
}

async function encodePicked(
  options: VideoPortOptions,
  request: ShrinkPickedOptions,
): Promise<ShrinkResult> {
  const { picked, quality } = request;
  let step: EncodeStep = { target: planVideo(picked, { quality }), quality };
  for (let attempt = 1; ; attempt += 1) {
    const outcome = await encodeOnce(options, { ...request, ...step, attempt });
    if (!("next" in outcome)) {
      return outcome;
    }
    step = outcome.next;
  }
}

interface EncodeOnceOptions extends ShrinkPickedOptions, EncodeStep {
  /** Counts from 1. */
  attempt: number;
}

/** `next` is what to try when the copy came out too large. */
async function encodeOnce(
  options: VideoPortOptions,
  request: EncodeOnceOptions,
): Promise<ShrinkResult | { next: EncodeStep }> {
  const { picked, quality, target, attempt } = request;
  const { bytes: sourceBytes, durationMs } = picked;
  const profile = VIDEO_PROFILES[quality];
  const source = { sourceBytes, durationMs };
  const result = await encodeWithin(options, {
    ...request,
    mostBytes: maxCopyBytes(source, { profile }),
  });
  if (isVideoEncoderFailure(result)) {
    return toShrinkResult(result);
  }
  const verdict = judgeEncode(
    { ...source, target, outputBytes: result.bytes, attempt },
    {
      profile,
      rateControl: options.host.rateControl,
      ...(quality === "high" ? { fallback: defaultPlan(picked) } : {}),
    },
  );
  if (verdict.action === "keep" && "path" in result) {
    return { file: { ...result, quality } };
  }
  const asked = estimateBytes(target, { durationMs });
  const size = `${target.width}x${target.height}`;
  options.log(`copy too large: try ${attempt}, ${size}, ${result.bytes} bytes, asked for ${asked}`);
  if (verdict.action === "retry") {
    const next = verdict.plan === "fallback" ? "default" : quality;
    return { next: { target: verdict.target, quality: next } };
  }
  return { reason: verdict.action === "refuse" ? refusal(verdict) : "cannotShrink" };
}

function defaultPlan(picked: PickedVideo) {
  return {
    target: planVideo(picked, { quality: "default" }),
    profile: VIDEO_PROFILES.default,
  };
}

interface EncodeWithinOptions extends EncodeStep {
  picked: PickedVideo;
  signal: AbortSignal;
  mostBytes: number;
}

/** The size a whole file would have had, when its encode was stopped. */
interface StoppedEncode {
  bytes: number;
}

/**
 * Encodes, and stops as soon as the file is larger than it may be: the rest of a long video would be
 * minutes of work for nothing. A host that does not report bytes finishes every encode.
 */
async function encodeWithin(
  portOptions: VideoPortOptions,
  options: EncodeWithinOptions,
): Promise<ShrinkVideoResult | StoppedEncode> {
  const { host, log } = portOptions;
  const { picked, target, signal, mostBytes } = options;
  let stopped: (StoppedEncode & { ended: Promise<void> }) | undefined;
  const stopListening = host.encoder.onVideoProgress(({ id, percent, bytes = 0 }) => {
    const isRunning = id === picked.id && !stopped && percent < 100;
    if (!isRunning || bytes <= mostBytes) {
      return;
    }
    const ended = host.encoder
      .cancelVideo({ id })
      .catch((error: unknown) => log(`cancel failed: ${String(error)}`));
    stopped = { bytes: Math.round((bytes * 100) / Math.max(1, percent)), ended };
  });
  try {
    const args = toShrinkArgs(target, { id: picked.id, mode: "encode" });
    const result = await runJob(host, { args, signal });
    if (!stopped || signal.aborted) {
      return result;
    }
    // Until the cancel has ended it may still remove the output, which would be the next try's.
    await stopped.ended;
    const isOtherFailure = isVideoEncoderFailure(result) && result.error !== "cancelled";
    return isOtherFailure ? result : { bytes: stopped.bytes };
  } finally {
    stopListening();
  }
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
