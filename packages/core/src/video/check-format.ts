import { checkFinishedSize, maxOutputBytes } from "./encode-target";
import type { AacFacts } from "./codec/parse-aac-config";
import type { SpsFacts } from "./codec/parse-sps";
import type { Movie, MovieFault } from "./mp4/parse-movie";
import { pictureTimes } from "./mp4/sample-table";
import type { AudioTrack, Rotation, Track, TrackEdit, VideoTrack } from "./mp4/parse-track";
import type { VideoProfile } from "./profiles";
import { VIDEO_LIMITS } from "./profiles";

/** Why a movie cannot be delivered as it is. */
export type VideoRejection =
  | MovieFault
  | "no-video-track"
  | "extra-track"
  | "metadata"
  | "unexpected-box"
  | "hidden-data"
  | "video-codec"
  | "video-profile"
  | "video-level"
  | "bit-depth"
  | "chroma"
  | "interlaced"
  | "hdr"
  | "pixel-shape"
  | "rotation"
  | "trimmed"
  | "keyframe-gap"
  | "audio-codec"
  | "audio-channels"
  | "picture-size"
  | "frame-rate"
  | "too-long"
  | "too-big"
  | "bitrate";

/** What a delivered clip shows: the picture size after rotation, in pixels, and the length in milliseconds. */
export interface VideoFacts {
  codec: "h264";
  width: number;
  height: number;
  durationMs: number;
  rotation: Rotation;
  audio: "aac" | "none";
  layout: "moov-first" | "moov-last";
}

/** The single video track of a movie, its single audio track if any, and how many other tracks it has. */
export interface PickedTracks {
  video: VideoTrack;
  audio: AudioTrack | undefined;
  others: number;
}

/** What a format check compares a movie against. bytes is the size the output would have. */
export interface FormatOptions {
  audio: AudioTrack | undefined;
  bytes: number;
  profile: VideoProfile;
}

/** The video track and the audio track whose lengths are compared. */
interface TrackPair {
  video: VideoTrack;
  audio: AudioTrack | undefined;
}

/** A set of accepted values. */
interface ChoiceOptions {
  choices: readonly number[];
}

/** Options for movieFacts. */
export interface MovieFactsOptions {
  picked: PickedTracks;
}

/** Colour tags from a colr box or an SPS. Missing tags are not a signal. */
interface ColourTags {
  primaries: number | undefined;
  transfer: number | undefined;
  matrix: number | undefined;
}

const BASELINE_PROFILE = 66;
/** Main and High. Baseline counts only in its constrained form, which every decoder plays. */
const DELIVERY_PROFILES: readonly number[] = [77, 100];
const DELIVERY_CHANNELS: readonly number[] = [1, 2];
const AAC_LOW_COMPLEXITY = 2;
const DELIVERY_BIT_DEPTH = 8;
const DELIVERY_CHROMA = 1;
const MAX_LEVEL = 41;
const HDR_PRIMARIES = 9;
const HDR_TRANSFERS: readonly number[] = [14, 15, 16, 18];
const HDR_MATRIXES: readonly number[] = [9, 10];
const MAX_HIDDEN_EDIT_MS = 100;
const MAX_EMPTY_MS = 1000;
export const MAX_KEYFRAME_GAP_MS = 5000;
export const FRAME_RATE_TOLERANCE = 1.02;
const FRAME_RATE_SLACK = 1;
/** Pictures closer than this share one refresh of a 120 Hz screen, so one of them is never seen. */
const MIN_PICTURE_GAP_MS = 8;
/** Least time one second's worth of pictures may take. Phone clips that speed up to 60 fps pass. */
const MIN_BURST_MS = 400;
const MS_PER_SECOND = 1000;

/** True when the value is present and one of the choices. */
function isOneOf(value: number | undefined, options: ChoiceOptions): boolean {
  return value !== undefined && options.choices.includes(value);
}

/** Longest track in milliseconds, rounded. */
function longestDurationMs(pair: TrackPair): number {
  const audioMs = pair.audio === undefined ? 0 : shownDurationMs(pair.audio);
  return Math.round(Math.max(shownDurationMs(pair.video), audioMs));
}

/** What a player shows of a track: AAC priming is stored in the file but cut by the edit list. */
function shownDurationMs(track: VideoTrack | AudioTrack): number {
  const { edit, durationMs } = track;
  if (edit === "complex") {
    return durationMs;
  }
  return durationMs + edit.emptyMs - edit.startMs - edit.endMs;
}

/** Longest track of a picked movie as shown, rounded to milliseconds. */
export function clipDurationMs(picked: PickedTracks): number {
  return longestDurationMs(picked);
}

/** Splits tracks into the one video track and at most one audio track. */
export function pickTracks(tracks: Track[]): PickedTracks | "extra-track" | "no-video-track" {
  const videos: VideoTrack[] = [];
  const audios: AudioTrack[] = [];
  let others = 0;
  for (const track of tracks) {
    if (track.kind === "video") {
      videos.push(track);
    } else if (track.kind === "audio") {
      audios.push(track);
    } else {
      others += 1;
    }
  }
  if (videos.length > 1 || audios.length > 1) {
    return "extra-track";
  }
  const onlyVideo = videos[0];
  if (onlyVideo === undefined) {
    return "no-video-track";
  }
  return { video: onlyVideo, audio: audios[0], others };
}

/** Facts for a delivered copy. undefined only when the rotation is not a quarter turn. */
export function movieFacts(movie: Movie, options: MovieFactsOptions): VideoFacts | undefined {
  const { video, audio } = options.picked;
  if (video.rotation === undefined) {
    return undefined;
  }
  return {
    codec: "h264",
    width: video.displayed.width,
    height: video.displayed.height,
    durationMs: clipDurationMs(options.picked),
    rotation: video.rotation,
    audio: audio === undefined ? "none" : "aac",
    layout: movie.layout,
  };
}

/** The first rejection of a video track in delivery-rule order, or undefined when it fits. */
export function checkFormat(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  return (
    checkCodec(video) ??
    checkColour(video) ??
    checkPicture(video, options) ??
    checkTiming(video, options) ??
    checkSound(options.audio) ??
    checkBudget(video, options)
  );
}

function checkCodec(video: VideoTrack): VideoRejection | undefined {
  const sps = video.sps;
  return (
    checkEntry(video) ??
    (sps === undefined ? "malformed" : checkSpsFields(sps)) ??
    checkInterlace(video)
  );
}

function checkEntry(video: VideoTrack): VideoRejection | undefined {
  return video.entry === "avc1" ? undefined : "video-codec";
}

function checkSpsFields(sps: SpsFacts): VideoRejection | undefined {
  return checkBitDepth(sps) ?? checkChroma(sps) ?? checkProfile(sps) ?? checkLevel(sps);
}

function checkBitDepth(sps: SpsFacts): VideoRejection | undefined {
  return sps.bitDepth === DELIVERY_BIT_DEPTH ? undefined : "bit-depth";
}

function checkChroma(sps: SpsFacts): VideoRejection | undefined {
  return sps.chromaFormat === DELIVERY_CHROMA ? undefined : "chroma";
}

function checkProfile(sps: SpsFacts): VideoRejection | undefined {
  const isConstrainedBaseline = sps.profile === BASELINE_PROFILE && sps.mainCompatible;
  const isDelivery = isOneOf(sps.profile, { choices: DELIVERY_PROFILES });
  return isDelivery || isConstrainedBaseline ? undefined : "video-profile";
}

function checkLevel(sps: SpsFacts): VideoRejection | undefined {
  return sps.level <= MAX_LEVEL ? undefined : "video-level";
}

function checkInterlace(video: VideoTrack): VideoRejection | undefined {
  const isInterlacedSps = video.sps?.interlaced === true;
  return isInterlacedSps || video.interlacedEntry ? "interlaced" : undefined;
}

function checkColour(video: VideoTrack): VideoRejection | undefined {
  const hasHdrColour = tagsSignalHdr(video.colour) || tagsSignalHdr(video.sps);
  return video.hdrBox || hasHdrColour ? "hdr" : undefined;
}

function tagsSignalHdr(tags: ColourTags | undefined): boolean {
  if (tags === undefined) {
    return false;
  }
  const isHdrPrimaries = tags.primaries === HDR_PRIMARIES;
  const isHdrTransfer = isOneOf(tags.transfer, { choices: HDR_TRANSFERS });
  const isHdrMatrix = isOneOf(tags.matrix, { choices: HDR_MATRIXES });
  return isHdrPrimaries || isHdrTransfer || isHdrMatrix;
}

function checkPicture(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  return checkPixelShape(video) ?? checkRotation(video) ?? checkPictureSize(video, options);
}

function checkPixelShape(video: VideoTrack): VideoRejection | undefined {
  const { width, height } = video.displayed;
  const hasOddSide = width % 2 !== 0 || height % 2 !== 0;
  const isStretched = !video.squareEntry || video.scaled;
  const isNonSquareSps = video.sps?.squarePixels === false;
  return hasOddSide || isStretched || isNonSquareSps ? "pixel-shape" : undefined;
}

function checkRotation(video: VideoTrack): VideoRejection | undefined {
  return video.rotation === undefined ? "rotation" : undefined;
}

function checkPictureSize(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  const { width, height } = video.displayed;
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  const isTooShort = shortSide > options.profile.shortSide;
  const isTooLong = longSide > options.profile.longSide;
  return isTooShort || isTooLong ? "picture-size" : undefined;
}

function checkTiming(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  return (
    checkTrim(video, options) ??
    checkKeyframeGap(video, options) ??
    checkFrameRate(video, options) ??
    checkLength(video, options) ??
    // Last: the checks above bound how many pictures there are to sort.
    checkPacing(video, options)
  );
}

function isTrimmed(edit: TrackEdit | "complex" | undefined): boolean {
  if (edit === undefined) {
    return false;
  }
  if (edit === "complex") {
    return true;
  }
  const isShifted = edit.startMs > MAX_HIDDEN_EDIT_MS || edit.endMs > MAX_HIDDEN_EDIT_MS;
  return isShifted || edit.emptyMs > MAX_EMPTY_MS;
}

function checkTrim(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  const isVideoTrimmed = isTrimmed(video.edit);
  const isAudioTrimmed = isTrimmed(options.audio?.edit);
  return isVideoTrimmed || isAudioTrimmed ? "trimmed" : undefined;
}

function checkKeyframeGap(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  const { duration, longestKeyframeGap } = video.table;
  if (duration <= 0 || shownDurationMs(video) < 1) {
    return "malformed";
  }
  // Track units to milliseconds through the track's own duration (the timescale is not kept here).
  const gapMs = (longestKeyframeGap * video.durationMs) / duration;
  const frameMs = MS_PER_SECOND / options.profile.framesPerSecond;
  return gapMs > MAX_KEYFRAME_GAP_MS + frameMs ? "keyframe-gap" : undefined;
}

function checkFrameRate(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  const seconds = video.durationMs / MS_PER_SECOND;
  const allowedSamples =
    options.profile.framesPerSecond * seconds * FRAME_RATE_TOLERANCE + FRAME_RATE_SLACK;
  return video.table.samples > allowedSamples ? "frame-rate" : undefined;
}

/** Pictures packed into a moment keep the average rate and the length, but nobody sees them. */
function checkPacing(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  const times = pictureTimes(video.table);
  const msPerUnit = video.durationMs / video.table.duration;
  const burst = options.profile.framesPerSecond;
  for (const [index, time] of times.entries()) {
    const gapMs = (time - (times[index - 1] ?? -Infinity)) * msPerUnit;
    const burstMs = (time - (times[index - burst] ?? -Infinity)) * msPerUnit;
    if (gapMs < MIN_PICTURE_GAP_MS || burstMs < MIN_BURST_MS) {
      return "frame-rate";
    }
  }
  return undefined;
}

function checkLength(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  const lengthMs = longestDurationMs({ video, audio: options.audio });
  return lengthMs > VIDEO_LIMITS.durationMs ? "too-long" : undefined;
}

function checkSound(audio: AudioTrack | undefined): VideoRejection | undefined {
  if (audio === undefined) {
    return undefined;
  }
  const aac = audio.aac;
  if (aac === undefined) {
    return "audio-codec";
  }
  return checkAac(aac);
}

function checkAac(aac: AacFacts): VideoRejection | undefined {
  const isLowComplexity = aac.objectType === AAC_LOW_COMPLEXITY;
  if (!isLowComplexity || aac.spectralReplication) {
    return "audio-codec";
  }
  const isDeliveryChannels = isOneOf(aac.channels, { choices: DELIVERY_CHANNELS });
  return isDeliveryChannels ? undefined : "audio-channels";
}

function checkBudget(video: VideoTrack, options: FormatOptions): VideoRejection | undefined {
  const sizeProblem = checkFinishedSize(options.bytes);
  if (sizeProblem !== undefined) {
    return sizeProblem;
  }
  const clip = {
    width: video.displayed.width,
    height: video.displayed.height,
    durationMs: video.durationMs,
  };
  const limit = maxOutputBytes(clip, { profile: options.profile });
  return options.bytes > limit ? "bitrate" : undefined;
}
