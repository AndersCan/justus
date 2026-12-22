import {
  RENDITION_EXT,
  TAKEN_AT_RE,
  VIDEO_LIMITS,
  findVideoProfile,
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
import { errText, type P2pLog } from "../p2p-log";
import type { Drive } from "../ports/drive-store";
import type { PhotoMeta } from "../photos/gallery";
import { refuse, type VideoRefusal } from "./video-refusal";

const VIDEO_EXT = ".mp4";
const VIDEO_MIME = "video/mp4";
/** One storage block, so no block of the album is shorter than it has to be. */
const PIECE_BYTES = 65_536;
export const MAX_POSTER_BYTES = 2 * 1024 * 1024;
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
  /** For the log line only. */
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
}

export interface AddVideoDeps {
  videoSwitch: VideoSwitch;
  target: VideoTarget;
  file: VideoFile;
  poster: Uint8Array;
  isCancelled: () => boolean;
  freeBytes: () => number | undefined;
  /** Runs work while no one is added to or removed from the album. */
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
  if (await hasSource(check.target.drive, { sha256: claim.source.sha256 })) {
    return refuse("duplicate");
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
  if (deps.file.size > VIDEO_LIMITS.bytes) {
    return refuse("too-big");
  }
  if (deps.file.size > claim.source.size) {
    return refuse("larger-than-source");
  }
  const profile = findVideoProfile(claim.quality);
  if (!profile || !isVideoProfileName(claim.quality)) {
    return refuse("bad-request", { detail: "quality" });
  }
  const checked = await validateVideo(deps.file, { profile });
  if (!checked.ok) {
    return refuse("not-shareable", { detail: checked.reason });
  }
  const video = toRecord(checked.facts, { quality: claim.quality });
  return deps.inTurn(async () => {
    // Waiting for the turn can take long: the album may have changed hands or got the same video.
    const late = await findEarlyRefusal(claim, early);
    return late ?? store({ claim, video }, deps);
  });
}

interface CheckedVideo {
  claim: VideoClaim;
  video: VideoRecord;
}

async function store(checked: CheckedVideo, deps: AddVideoDeps): Promise<AddVideoResult> {
  if (deps.isCancelled()) {
    return refuse("cancelled");
  }
  const { drive } = deps.target;
  const { source } = checked.claim;
  const id = deps.newId();
  const videoPath = `/photos/${id}${VIDEO_EXT}`;
  const posterPath = `/thumbs/${id}${RENDITION_EXT}`;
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
    // The poster goes first, so a phone that sees the video can show it.
    await drive.put(posterPath, deps.poster);
    refusal = await writeFile({ path: videoPath, metadata }, deps);
  } catch (thrown: unknown) {
    refusal = refuseThrown(thrown);
  }
  if (!refusal && deps.isCancelled()) {
    refusal = refuse("cancelled");
  }
  if (refusal) {
    await eraseFile(drive, { path: videoPath, log: deps.log });
    await eraseFile(drive, { path: posterPath, log: deps.log });
    return refusal;
  }
  return { kind: "added", id, ext: VIDEO_EXT, size: deps.file.size, metadata };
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
      if (deps.isCancelled()) {
        return refuse("cancelled");
      }
      const length = Math.min(PIECE_BYTES, file.size - offset);
      const piece = await file.read(offset, length);
      if (piece.byteLength !== length) {
        return refuse("failed", { detail: "the file changed while it was read" });
      }
      await writer.write(piece);
    }
    const refusal = deps.isCancelled() ? refuse("cancelled") : deps.target.findRefusal();
    if (refusal) {
      return refusal;
    }
    await writer.end();
    isStored = true;
    return undefined;
  } finally {
    if (!isStored) {
      await writer.abort();
    }
  }
}

interface EraseOptions {
  path: string;
  log: P2pLog;
}

/** Deletes the bytes and the entry, if there are any. */
async function eraseFile(drive: Drive, options: EraseOptions): Promise<void> {
  // The entry goes even when its bytes could not be cleared.
  for (const step of [() => drive.clear(options.path), () => drive.del(options.path)]) {
    try {
      await step();
    } catch (thrown: unknown) {
      options.log("error", { where: "video.erase", err: errText(thrown) });
    }
  }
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
  if (poster.byteLength > MAX_POSTER_BYTES) {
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

function refuseThrown(thrown: unknown): VideoRefusal {
  const code = thrown instanceof Error && "code" in thrown ? thrown.code : undefined;
  if (code === "ENOSPC") {
    return refuse("no-space");
  }
  // A file error's text holds the path, and so the file's name.
  return refuse("failed", { detail: typeof code === "string" ? code : errText(thrown) });
}

/** Keeps free text out of the log: a codec or an encoder is one short word. */
function logWord(word: string | undefined): string {
  return word !== undefined && LOG_WORD.test(word) ? word : "unknown";
}
