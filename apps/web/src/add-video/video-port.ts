import {
  checkRemux,
  type EncodeTarget,
  type EncodeVerdict,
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
import type { KillMarker } from "./kill-marker";
import type { LandedSave, VideoHost } from "./video-host";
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

export interface VideoPortOptions {
  host: VideoHost;
  marker: KillMarker;
  /** Whether this file is already in the album, as far as this device knows. */
  isInAlbum(file: AlbumFile): boolean;
  removeFromAlbum(entry: AlbumEntry): Promise<unknown>;
  wait(ms: number): Promise<void>;
  /** Takes no file name and no album name. */
  log(message: string): void;
}

export interface VideoPort extends AddVideoPort {
  /** Keeps what the pick found out about each video. Call before the videos join the queue. */
  accept(items: PickedVideoItem[]): void;
  /** Deletes the files of every picked video whose id is not in `ids`. */
  releaseAllBut(ids: ReadonlySet<string>): void;
}

/** Does the machine's work on one host. What to make of each video is decided by the core package. */
export function createVideoPort(options: VideoPortOptions): VideoPort {
  const { host, marker } = options;
  const pickedById = new Map<string, PickedVideoItem>();
  const running = new Map<string, Promise<unknown>>();

  function findReadable(id: string): PickedVideo | undefined {
    const picked = pickedById.get(id);
    return picked && !isVideoEncoderFailure(picked) ? picked : undefined;
  }

  return {
    accept(picked) {
      for (const video of picked) {
        pickedById.set(video.id, video);
      }
    },
    releaseAllBut(ids) {
      const unused = [...pickedById.keys()].filter((id) => !ids.has(id));
      for (const id of unused) {
        pickedById.delete(id);
        running.delete(id);
        host.encoder
          .releaseVideo({ id })
          .catch((error: unknown) => options.log(`release failed: ${String(error)}`));
      }
    },
    async check(video) {
      marker.write(video);
      const picked = pickedById.get(video.id);
      if (!picked) {
        return { reason: "cannotRead" };
      }
      if (isVideoEncoderFailure(picked)) {
        options.log(`cannot read: ${picked.error} ${picked.detail}`);
        return { reason: ENCODER_REASONS[picked.error] };
      }
      if (options.isInAlbum({ folderId: video.folderId, sha256: picked.sha256 })) {
        return { reason: "alreadyThere" };
      }
      const offer = offerSizes(picked);
      if ("reason" in offer || picked.canEncode.short720) {
        return offer;
      }
      const isCopied = await canCopy(host, { picked, quality: "default" });
      return isCopied ? offer : { reason: "cannotEncode" };
    },
    shrink(request) {
      const picked = findReadable(request.video.id);
      if (!picked) {
        return Promise.resolve({ reason: "cannotRead" });
      }
      const work = shrinkPicked(options, { ...request, picked, copy: "allowed" });
      running.set(picked.id, work);
      return work;
    },
    save(request) {
      const picked = findReadable(request.video.id);
      if (!picked) {
        return Promise.resolve({ reason: "cannotRead" });
      }
      const work = savePicked(options, { ...request, picked });
      running.set(picked.id, work);
      return work;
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
  /** A file is not copied a second time once the backend refused its copy. */
  copy: "allowed" | "refused";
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
    const result = copied ?? (await encodePicked(host, request));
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
  return result.bytes <= picked.bytes ? { file: { ...result, isCopy: true } } : undefined;
}

function copyOf(picked: PickedVideo) {
  return { id: picked.id, mode: "remux" } as const;
}

async function encodePicked(host: VideoHost, request: ShrinkPickedOptions): Promise<ShrinkResult> {
  const first = planVideo(request.picked, { quality: request.quality });
  const outcome = await encodeOnce(host, { ...request, target: first, attempt: "first" });
  if (!("lower" in outcome)) {
    return outcome;
  }
  const second = await encodeOnce(host, { ...request, target: outcome.lower, attempt: "retry" });
  return "lower" in second ? { reason: "cannotShrink" } : second;
}

interface EncodeOnceOptions extends ShrinkPickedOptions {
  target: EncodeTarget;
  attempt: "first" | "retry";
}

/** `lower` is the smaller target to try when the copy came out larger than the source. */
async function encodeOnce(
  host: VideoHost,
  options: EncodeOnceOptions,
): Promise<ShrinkResult | { lower: EncodeTarget }> {
  const { picked, quality, signal, target, attempt } = options;
  const args = toShrinkArgs(target, { id: picked.id, mode: "encode" });
  const result = await runJob(host, { args, signal });
  if (isVideoEncoderFailure(result)) {
    return toShrinkResult(result);
  }
  const verdict = judgeEncode(
    { target, outputBytes: result.bytes, sourceBytes: picked.bytes, attempt },
    { profile: VIDEO_PROFILES[quality] },
  );
  if (verdict.action === "keep") {
    return { file: result };
  }
  return verdict.action === "retry" ? { lower: verdict.target } : { reason: refusal(verdict) };
}

function refusal(verdict: Extract<EncodeVerdict, { action: "refuse" }>): VideoReason {
  return verdict.reason === "too-big" ? "tooBig" : "cannotShrink";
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
}

/** On a phone only the backend reads the finished file. When it refuses a copy, the video is encoded once instead. */
async function saveOrEncode(
  options: VideoPortOptions,
  request: SavePickedOptions,
): Promise<LandedSave> {
  const landed = await options.host.save(request);
  const isRefusedCopy =
    request.file.isCopy === true && "reason" in landed && landed.reason === "cannotShrink";
  if (!isRefusedCopy || request.signal.aborted) {
    return landed;
  }
  const encoded = await shrinkPicked(options, { ...request, copy: "refused", progress: () => {} });
  if ("file" in encoded) {
    return options.host.save({ ...request, file: encoded.file });
  }
  return "reason" in encoded ? encoded : { reason: "interrupted" };
}

/** An entry that landed after the save was given up is taken out of the album again. */
async function savePicked(
  options: VideoPortOptions,
  request: SavePickedOptions,
): Promise<SaveResult> {
  const landed = await saveOrEncode(options, request);
  if ("reason" in landed) {
    return landed;
  }
  if (!request.signal.aborted) {
    return { added: true };
  }
  await options.removeFromAlbum({ id: landed.id, folderId: request.video.folderId });
  return { reason: "cancelled" };
}
