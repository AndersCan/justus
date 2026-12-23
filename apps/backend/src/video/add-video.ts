import {
  COPY_ENCODER,
  TAKEN_AT_RE,
  VIDEO_LIMITS,
  findVideoProfile,
  fitsAsCopy,
  isSha256Hex,
  isVideoProfileName,
  validateVideo,
  type VideoFacts,
  type VideoFile,
  type VideoProfileName,
  type VideoRecord,
  type VideoSwitch,
} from "@justus/core";
import { SPARE_BYTES } from "../albums/move-space";
import type { P2pLog } from "../p2p-log";
import type { Drive } from "../ports/drive-store.ts";
import type { PhotoMeta } from "../photos/gallery";
import type { CancelSwitch } from "./cancel-switch.ts";
import { hasPrivateMetadata } from "./poster-privacy.ts";
import type { UnfinishedAdds } from "./unfinished-adds.ts";
import { VIDEO_EXT, eraseVideo, videoPathsOf } from "./video-paths.ts";
import { refuse, refuseThrown, type VideoRefusal } from "./video-refusal.ts";

const VIDEO_MIME = "video/mp4";
/** One storage block, so no block of the album is shorter than it has to be. */
const PIECE_BYTES = 65_536;
const MAX_NAME_LENGTH = 255;
const JPEG_START = [0xff, 0xd8, 0xff];
const LOG_WORD = /^[\w.-]{1,40}$/;

/** What the adding device says about the video the person picked. */
export interface VideoSourceClaim {
  name: string;
  /** Of the picked file, so picking it again is caught although the copy differs. */
  sha256: string;
  size: number;
  takenAt?: string;
  /** For the log line only. */
  codec?: string;
  /** For the log line, and `COPY_ENCODER` for a copy, which may be a little larger than its source. */
  encoder?: string;
}

export interface VideoClaim {
  quality: string;
  source: VideoSourceClaim;
}

/** The album a video goes into. */
export interface VideoTarget {
  drive: Drive;
  /** Why this phone may not add to the album at this moment. */
  findRefusal: () => VideoRefusal | undefined;
  /** Why not to add a video made of these bytes: this phone's own still comes from the drive the album left, or that drive did not answer. */
  findTwinOnItsWay?: (sha256: string) => Promise<VideoRefusal | undefined>;
}

export interface AddVideoDeps {
  videoSwitch: VideoSwitch;
  target: VideoTarget;
  file: VideoFile;
  poster: Uint8Array;
  cancelSwitch: CancelSwitch;
  unfinished: Pick<UnfinishedAdds, "begin" | "end">;
  freeBytes: () => number | undefined;
  /**
   * Runs work while the album keeps its people and its drives. Any lock it takes is held from the
   * first byte written: a drive takes one file at a time, so a photo that held a lock this add
   * asked for later would wait for the video, and the video for the photo.
   */
  inTurn: <T>(run: () => Promise<T>) => Promise<T>;
  newId: () => string;
  nextAddedAt: () => number;
  now: () => number;
  log: P2pLog;
}

export interface AddedVideo {
  kind: "added";
  id: string;
  ext: string;
  size: number;
  metadata: PhotoMeta & { sha256: string; video: VideoRecord };
}

export type AddVideoResult = AddedVideo | VideoRefusal;

/** What `findEarlyRefusal` needs: everything known before the bytes arrive. */
export interface EarlyCheck {
  videoSwitch: VideoSwitch;
  target: VideoTarget;
  freeBytes: () => number | undefined;
  /** Bytes the add will take on this disk. */
  neededBytes: number;
}

/** Checks a finished video and stores it. The entry is written last; anything but "added" leaves nothing behind. */
export async function addVideo(claim: VideoClaim, deps: AddVideoDeps): Promise<AddVideoResult> {
  const startedAt = deps.now();
  const result = await checkAndStore(claim, deps).catch(refuseThrown);
  deps.log("video.add", {
    result: result.kind === "added" ? "added" : result.code,
    ...(result.kind === "refused" && result.detail !== undefined ? { why: result.detail } : {}),
    quality: isVideoProfileName(claim.quality) ? claim.quality : "unknown",
    bytes: deps.file.size,
    sourceBytes: claim.source.size,
    sourceCodec: logWord(claim.source.codec),
    encoder: logWord(claim.source.encoder),
    ms: deps.now() - startedAt,
  });
  return result;
}

/** Refuses what can be refused before the file is received. */
export async function findEarlyRefusal(
  claim: VideoClaim,
  check: EarlyCheck,
): Promise<VideoRefusal | undefined> {
  if (check.videoSwitch === "off") {
    return refuse("off");
  }
  const refusal = check.target.findRefusal() ?? findClaimProblem(claim);
  if (refusal) {
    return refusal;
  }
  const { drive, findTwinOnItsWay } = check.target;
  // First what is on its way: a video that arrives in between is on the drive.
  const twinRefusal = await findTwinOnItsWay?.(claim.source.sha256);
  if (await hasSource(drive, { sha256: claim.source.sha256 })) {
    return refuse("duplicate");
  }
  if (twinRefusal) {
    return twinRefusal;
  }
  const free = check.freeBytes();
  if (free !== undefined && free < check.neededBytes + SPARE_BYTES) {
    return refuse("no-space");
  }
  return undefined;
}

async function checkAndStore(claim: VideoClaim, deps: AddVideoDeps): Promise<AddVideoResult> {
  const early = { ...deps, neededBytes: deps.file.size + deps.poster.byteLength };
  const refusal = await findEarlyRefusal(claim, early);
  if (refusal) {
    return refusal;
  }
  if (!isPoster(deps.poster)) {
    return refuse("bad-poster");
  }
  if (hasPrivateMetadata(deps.poster)) {
    return refuse("bad-poster", { detail: "metadata" });
  }
  if (deps.file.size > VIDEO_LIMITS.bytes) {
    return refuse("too-big");
  }
  if (isLargerThanSource(claim, { bytes: deps.file.size })) {
    return refuse("larger-than-source");
  }
  const profile = findVideoProfile(claim.quality);
  if (!profile || !isVideoProfileName(claim.quality)) {
    return refuse("bad-request", { detail: "quality" });
  }
  const checked = await validateVideo(untilCancelled(deps), { profile });
  if (deps.cancelSwitch.isCancelled()) {
    return refuse("cancelled");
  }
  if (!checked.ok) {
    const code = checked.reason === "truncated" ? "damaged" : "not-shareable";
    return refuse(code, { detail: checked.reason });
  }
  const video = toRecord(checked.facts, { quality: claim.quality });
  return takeTurn(deps, async () => {
    // Waiting for the turn can take long: the album may have changed hands or got the same video.
    const late = await findEarlyRefusal(claim, early);
    return late ?? store({ claim, video }, deps);
  });
}

interface FinishedFile {
  bytes: number;
}

/** The size the person was shown is the most an encode may have; a copy may need room for its index. */
function isLargerThanSource(claim: VideoClaim, file: FinishedFile): boolean {
  const { size: sourceBytes, encoder } = claim.source;
  if (encoder === COPY_ENCODER) {
    return !fitsAsCopy(file.bytes, { sourceBytes });
  }
  return file.bytes > sourceBytes;
}

/** The file, with nothing more to read after a cancel, so the check of a long video ends at once. */
function untilCancelled(deps: AddVideoDeps): VideoFile {
  const { file, cancelSwitch } = deps;
  return {
    size: file.size,
    read: async (offset, length) =>
      cancelSwitch.isCancelled() ? new Uint8Array(0) : file.read(offset, length),
  };
}

/** Runs the work in the album's turn. A cancel while waiting answers at once; the turn then does nothing. */
export async function takeTurn<Result>(
  deps: Pick<AddVideoDeps, "cancelSwitch" | "inTurn">,
  work: () => Promise<Result | VideoRefusal>,
): Promise<Result | VideoRefusal> {
  const { cancelSwitch } = deps;
  let hasStarted = false;
  const turn = deps.inTurn(async () => {
    if (cancelSwitch.isCancelled()) {
      return refuse("cancelled");
    }
    hasStarted = true;
    return work();
  });
  // Work that has started is waited for: it erases what it wrote.
  const givenUp = cancelSwitch.whenCancelled.then(() => (hasStarted ? turn : refuse("cancelled")));
  return Promise.race([turn, givenUp]);
}

interface CheckedVideo {
  claim: VideoClaim;
  video: VideoRecord;
}

async function store(checked: CheckedVideo, deps: AddVideoDeps): Promise<AddVideoResult> {
  if (deps.cancelSwitch.isCancelled()) {
    return refuse("cancelled");
  }
  const { drive } = deps.target;
  const { source } = checked.claim;
  const id = deps.newId();
  const paths = videoPathsOf(id);
  const add = { driveKey: drive.key, id };
  const takenAt = source.takenAt;
  const metadata = {
    addedAt: deps.nextAddedAt(),
    name: source.name.trim(),
    mime: VIDEO_MIME,
    sha256: source.sha256,
    ...(takenAt !== undefined && TAKEN_AT_RE.test(takenAt) ? { takenAt } : {}),
    thumb: true as const,
    video: checked.video,
  };
  let refusal: VideoRefusal | undefined;
  try {
    deps.unfinished.begin(add);
    // The poster goes first, so a phone that sees the video can show it.
    await writePoster(drive, { path: paths.poster, bytes: deps.poster });
    refusal = await writeFile({ path: paths.video, metadata }, deps);
  } catch (thrown: unknown) {
    refusal = refuseThrown(thrown);
  }
  const isClean = refusal === undefined || (await eraseVideo(drive, { id, log: deps.log }));
  // What could not be erased is tried again at the next start.
  if (isClean) {
    deps.unfinished.end(add);
  }
  if (refusal) {
    return refusal;
  }
  return { kind: "added", id, ext: VIDEO_EXT, size: deps.file.size, metadata };
}

interface PosterFile {
  path: string;
  bytes: Uint8Array;
}

/** Streamed although it is small: when the app is killed in it, the drive clears the bytes at the next start. */
export async function writePoster(
  drive: Pick<Drive, "writeStream">,
  poster: PosterFile,
): Promise<void> {
  const writer = drive.writeStream(poster.path);
  try {
    await writer.write(poster.bytes);
    await writer.end();
  } finally {
    await writer.abort();
  }
}

interface TargetFile {
  path: string;
  metadata: PhotoMeta;
}

async function writeFile(
  target: TargetFile,
  deps: AddVideoDeps,
): Promise<VideoRefusal | undefined> {
  const { file } = deps;
  const writer = deps.target.drive.writeStream(target.path, { metadata: { ...target.metadata } });
  let isStored = false;
  try {
    for (let offset = 0; offset < file.size; offset += PIECE_BYTES) {
      const refusal = findStop(deps);
      if (refusal) {
        return refusal;
      }
      const length = Math.min(PIECE_BYTES, file.size - offset);
      const piece = await file.read(offset, length);
      if (piece.byteLength !== length) {
        return refuse("failed", { detail: "the file changed while it was read" });
      }
      await writer.write(piece);
    }
    const refusal = findStop(deps);
    if (refusal) {
      return refusal;
    }
    await writer.end();
    isStored = true;
    return deps.cancelSwitch.settle() ? undefined : refuse("cancelled");
  } finally {
    if (!isStored) {
      await writer.abort();
    }
  }
}

/** Why an add, or a copy from another album, must stop here: it was cancelled, or the album is no longer this phone's to write. */
export function findStop(
  deps: Pick<AddVideoDeps, "cancelSwitch" | "target">,
): VideoRefusal | undefined {
  return deps.cancelSwitch.isCancelled() ? refuse("cancelled") : deps.target.findRefusal();
}

function findClaimProblem(claim: VideoClaim): VideoRefusal | undefined {
  const { source } = claim;
  const name = source.name.trim();
  if (name === "" || name.length > MAX_NAME_LENGTH) {
    return refuse("bad-request", { detail: "name" });
  }
  if (!isSha256Hex(source.sha256)) {
    return refuse("bad-request", { detail: "sha256" });
  }
  if (!Number.isSafeInteger(source.size) || source.size < 1) {
    return refuse("bad-request", { detail: "size" });
  }
  if (!isVideoProfileName(claim.quality)) {
    return refuse("bad-request", { detail: "quality" });
  }
  return undefined;
}

interface SourceHash {
  sha256: string;
}

/** Reads this phone's own drive, not the index in memory: that one is empty after a restart. */
async function hasSource(drive: Drive, source: SourceHash): Promise<boolean> {
  for await (const entry of drive.list("/photos")) {
    if (entry.metadata.sha256 === source.sha256) {
      return true;
    }
  }
  return false;
}

function isPoster(poster: Uint8Array): boolean {
  if (poster.byteLength > VIDEO_LIMITS.posterBytes) {
    return false;
  }
  return JPEG_START.every((byte, index) => poster[index] === byte);
}

interface RecordOptions {
  quality: VideoProfileName;
}

function toRecord(facts: VideoFacts, options: RecordOptions): VideoRecord {
  const { codec, width, height } = facts;
  const durationMs = Math.max(1, Math.round(facts.durationMs));
  return { codec, durationMs, width, height, quality: options.quality };
}

/** Keeps free text out of the log: a codec or an encoder is one short word. */
function logWord(word: string | undefined): string {
  return word !== undefined && LOG_WORD.test(word) ? word : "unknown";
}
