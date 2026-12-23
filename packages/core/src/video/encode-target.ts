import { VIDEO_LIMITS, type VideoProfile } from "./profiles";

/** What the source says about itself. Sizes are as displayed. An unusable number counts as unknown. */
export interface VideoSource {
  width: number;
  height: number;
  framesPerSecond: number | undefined;
  /** Whole file, video plus audio, in bits per second. */
  bitrate: number | undefined;
  audio: "present" | "none";
}

/** The output to encode to. Audio is 0 when the source has none. */
export interface EncodeTarget {
  width: number;
  height: number;
  framesPerSecond: number;
  videoBitrate: number;
  audioBitrate: number;
}

/** A picture size in pixels. */
export interface Picture {
  width: number;
  height: number;
}

/** The profile the planning uses. */
export interface ProfileOptions {
  profile: VideoProfile;
}

/** A clip length in milliseconds. */
export interface DurationOptions {
  durationMs: number;
}

/** What bounds a finished file: its length and the profile it was made for. */
export interface OutputLimitOptions extends DurationOptions, ProfileOptions {}

/** A size change as a fraction, numerator over denominator. */
export interface PictureScale {
  numerator: number;
  denominator: number;
}

/** Audio and video rates for one picture. */
export interface Rates {
  videoBitrate: number;
  audioBitrate: number;
}

/** A finished encode as the caller measured it. */
export interface FinishedEncode {
  target: EncodeTarget;
  outputBytes: number;
  sourceBytes: number;
  /** Of the source, as picked. */
  durationMs: number;
  /** Counts from 1. */
  attempt: number;
}

export type LimitProblem = "too-long" | "too-big";

export type EncodeVerdict =
  | { action: "keep" }
  | { action: "retry"; target: EncodeTarget }
  | { action: "refuse"; reason: "not-small-enough" | "too-big" };

/** Everything one plan needs, computed once. */
interface PlanContext extends ProfileOptions {
  source: VideoSource;
  framesPerSecond: number;
}

const MAX_SIDE = 16_384;
const SIZE_SAFETY_FACTOR = 1.1;
/**
 * Extra length every clip is budgeted for. An encoder overshoots most in its first seconds, and on a
 * short clip nothing after them evens it out. It costs at most 1.6 MB a clip at the default, 3.2 MB at High.
 */
const SETTLING_SECONDS = 5;
/** A finished file can end a little before its source, by a dropped last frame. Whoever only knows the source counts on that. */
const LOST_END_MS = 500;
/** A small clip leaves an encoder little room, so the first corrections can still come out too large. */
const MAX_ATTEMPTS = 4;
/** Aims below the ceiling, since an encoder that overshot once is likely to do so again. */
const RETRY_AIM = 0.85;
/** How much of the short side is kept below the last step. A lower rate alone changes nothing for an encoder that is at its coarsest. */
const SMALL_STEP: PictureScale = { numerator: 3, denominator: 4 };

/**
 * Output size, frame rate and bitrates for a source. Fits the profile's short
 * and long sides, never upscales, and walks down the steps until the picture
 * has enough bits per pixel. Unusable source numbers count as unknown, so the
 * result is always finite and valid.
 */
export function planEncode(source: VideoSource, options: ProfileOptions): EncodeTarget {
  const context: PlanContext = {
    profile: options.profile,
    source,
    framesPerSecond: planFramesPerSecond(source.framesPerSecond, options),
  };
  return pickStep(planLadder(context), context);
}

/**
 * Video rate for a picture: the profile rate scaled by pixel count, never up.
 * An unusable picture counts as the full profile picture.
 */
export function scaledVideoBitrate(picture: Picture, options: ProfileOptions): number {
  const profile = options.profile;
  const sized = knownPicture(picture, options);
  const share = Math.min(1, (sized.width * sized.height) / (profile.shortSide * profile.longSide));
  return Math.max(1, Math.round(profile.videoBitrate * share));
}

/**
 * The most bytes a finished file of this length may have: the profile's rates over the length with a
 * 10% margin, over a few seconds more, and never above the upload limit. The picture does not count:
 * a smaller one is the way out for an encoder that cannot go lower at the same picture. An unusable
 * length is budgeted as the longest clip the limits allow.
 */
export function maxOutputBytes(options: OutputLimitOptions): number {
  const { profile } = options;
  const seconds = knownDuration(options.durationMs) / 1000;
  const bytesPerSecond = (profile.videoBitrate + profile.audioBitrate) / 8;
  const bytes = bytesPerSecond * (seconds * SIZE_SAFETY_FACTOR + SETTLING_SECONDS);
  return Math.min(Math.floor(bytes), VIDEO_LIMITS.bytes);
}

/** Estimated output size of a target over a clip length, rounded up. */
export function estimateBytes(target: EncodeTarget, options: DurationOptions): number {
  const seconds = knownDuration(options.durationMs) / 1000;
  return Math.ceil(((target.videoBitrate + target.audioBitrate) * seconds) / 8);
}

/**
 * Checks a clip before any work: too long, or its estimated output over the
 * upload limit. An unusable length is checked as the longest allowed clip.
 */
export function checkBeforeWork(
  target: EncodeTarget,
  options: DurationOptions,
): LimitProblem | undefined {
  if (knownDuration(options.durationMs) > VIDEO_LIMITS.durationMs) {
    return "too-long";
  }
  if (estimateBytes(target, options) > VIDEO_LIMITS.bytes) {
    return "too-big";
  }
  return undefined;
}

/** The hard upload limit on a finished file. Anything not a number under the limit, NaN included, is too big. */
export function checkFinishedSize(bytes: number): "too-big" | undefined {
  if (bytes <= VIDEO_LIMITS.bytes) {
    return undefined;
  }
  return "too-big";
}

/**
 * What to do with a finished encode: keep it when it is no larger than the source and than what the
 * backend takes for its length, try again lower a few times, or refuse. The backend checks the file
 * against the same `maxOutputBytes`, so it takes every encode that is kept.
 */
export function judgeEncode(finished: FinishedEncode, options: ProfileOptions): EncodeVerdict {
  const { outputBytes, sourceBytes, durationMs } = finished;
  const sureLengthMs = Math.max(0, knownDuration(durationMs) - LOST_END_MS);
  const lengthCeiling = maxOutputBytes({ ...options, durationMs: sureLengthMs });
  const ceiling = Math.min(sourceBytes, lengthCeiling);
  if (outputBytes <= ceiling) {
    return { action: "keep" };
  }
  if (finished.attempt < MAX_ATTEMPTS && Number.isFinite(outputBytes)) {
    return { action: "retry", target: lowerTarget(finished, { ...options, ceiling }) };
  }
  const isTooBig = checkFinishedSize(outputBytes) === "too-big";
  return { action: "refuse", reason: isTooBig ? "too-big" : "not-small-enough" };
}

interface LowerOptions extends ProfileOptions {
  /** The most bytes the next encode may have. */
  ceiling: number;
}

/**
 * The next encode to try. When the file is only too large for its length, the first retry keeps the
 * picture and lowers the rate. After that the picture shrinks too, since a lower rate alone changes
 * nothing for an encoder that is at its coarsest.
 */
function lowerTarget(finished: FinishedEncode, options: LowerOptions): EncodeTarget {
  const { target, outputBytes, attempt } = finished;
  const rateShare = (options.ceiling / outputBytes) * RETRY_AIM;
  const isAboveSource = outputBytes > finished.sourceBytes;
  if (attempt === 1 && !isAboveSource) {
    return { ...target, videoBitrate: atLeastOne(target.videoBitrate * rateShare) };
  }
  const picture = smallerPicture(target, { ...options, attempt });
  if (!isAboveSource) {
    // The rate was not what made the file too large, so the smaller picture gets its full one.
    return { ...target, ...picture, videoBitrate: scaledVideoBitrate(picture, options) };
  }
  const pixelShare = (picture.width * picture.height) / (target.width * target.height);
  const videoBitrate = atLeastOne(target.videoBitrate * Math.min(pixelShare, rateShare));
  return { ...target, ...picture, videoBitrate };
}

function atLeastOne(rate: number): number {
  return Math.max(1, Math.floor(rate));
}

interface SmallerOptions extends ProfileOptions {
  /** The try that came out too large. */
  attempt: number;
}

/** The next step below this picture, or the last step for the last try. Below the last step, a fixed share. */
function smallerPicture(picture: Picture, options: SmallerOptions): Picture {
  const shortSide = Math.min(picture.width, picture.height);
  const below = options.profile.steps.filter((step) => step < shortSide);
  const isLastTry = options.attempt === MAX_ATTEMPTS - 1;
  const step = isLastTry ? below.at(-1) : below[0];
  const scale = step === undefined ? SMALL_STEP : { numerator: step, denominator: shortSide };
  return scalePicture(picture, scale);
}

/** The natural size first, then each step below its short side, in the source's shape. */
function planLadder(context: PlanContext): Picture[] {
  const sourcePicture = knownPicture(context.source, context);
  const natural = fitPicture(sourcePicture, context);
  const naturalShort = Math.min(natural.width, natural.height);
  const sourceShort = Math.min(sourcePicture.width, sourcePicture.height);
  const ladder: Picture[] = [natural];
  for (const step of context.profile.steps) {
    if (step < naturalShort) {
      ladder.push(scalePicture(sourcePicture, { numerator: step, denominator: sourceShort }));
    }
  }
  return ladder;
}

/** The first ladder size with enough video bits per pixel; the last size when none has. */
function pickStep(ladder: readonly Picture[], context: PlanContext): EncodeTarget {
  let chosen = ladder[0];
  for (const picture of ladder) {
    chosen = picture;
    if (planRates(picture, context).videoBitrate >= requiredVideoBitrate(picture, context)) {
      break;
    }
  }
  return makeTarget(chosen, context);
}

function makeTarget(picture: Picture, context: PlanContext): EncodeTarget {
  const rates = planRates(picture, context);
  return {
    width: picture.width,
    height: picture.height,
    framesPerSecond: context.framesPerSecond,
    videoBitrate: rates.videoBitrate,
    audioBitrate: rates.audioBitrate,
  };
}

/** Total rate is the scaled profile rate, held to the source rate. Audio takes at most a quarter of it. */
function planRates(picture: Picture, context: PlanContext): Rates {
  const hasAudio = context.source.audio === "present";
  const audioAsked = hasAudio ? context.profile.audioBitrate : 0;
  const ceiling = scaledVideoBitrate(picture, context) + audioAsked;
  const sourceRate = knownRate(context.source.bitrate);
  const capped = sourceRate === undefined ? ceiling : Math.min(ceiling, sourceRate);
  const total = Math.max(1, Math.floor(capped));
  const audioBitrate = hasAudio ? Math.min(context.profile.audioBitrate, Math.floor(total / 4)) : 0;
  return { videoBitrate: Math.max(1, total - audioBitrate), audioBitrate };
}

/** The least video rate that keeps enough bits per pixel per frame at this picture. */
function requiredVideoBitrate(picture: Picture, context: PlanContext): number {
  return context.profile.minBitsPerPixel * picture.width * picture.height * context.framesPerSecond;
}

/** The source's frame rate when it is known and at or below the cap, else the cap. */
function planFramesPerSecond(sourceRate: number | undefined, options: ProfileOptions): number {
  const known = knownRate(sourceRate);
  if (known !== undefined && known <= options.profile.framesPerSecond) {
    return known;
  }
  return options.profile.framesPerSecond;
}

/** The source scaled to fit the profile's short and long sides, never up. */
function fitPicture(source: Picture, options: ProfileOptions): Picture {
  const profile = options.profile;
  const sourceShort = Math.min(source.width, source.height);
  const sourceLong = Math.max(source.width, source.height);
  if (sourceShort <= profile.shortSide && sourceLong <= profile.longSide) {
    return scalePicture(source, { numerator: 1, denominator: 1 });
  }
  // Compares shortSide / sourceShort with longSide / sourceLong without dividing.
  const shortLimits = profile.shortSide * sourceLong <= profile.longSide * sourceShort;
  if (shortLimits) {
    return scalePicture(source, { numerator: profile.shortSide, denominator: sourceShort });
  }
  return scalePicture(source, { numerator: profile.longSide, denominator: sourceLong });
}

/** A picture scaled by a fraction. Multiplies before dividing, then makes sides even. */
function scalePicture(picture: Picture, scale: PictureScale): Picture {
  return evenPicture({
    width: (picture.width * scale.numerator) / scale.denominator,
    height: (picture.height * scale.numerator) / scale.denominator,
  });
}

function evenPicture(picture: Picture): Picture {
  return { width: evenSide(picture.width), height: evenSide(picture.height) };
}

function evenSide(side: number): number {
  const whole = Math.floor(side);
  return Math.max(2, whole - (whole % 2));
}

function knownPicture(picture: Picture, options: ProfileOptions): Picture {
  const width = usableSide(picture.width);
  const height = usableSide(picture.height);
  if (width === undefined || height === undefined) {
    return { width: options.profile.longSide, height: options.profile.shortSide };
  }
  return { width, height };
}

function usableSide(side: number): number | undefined {
  if (side >= 1 && side <= MAX_SIDE) {
    return Math.floor(side);
  }
  return undefined;
}

function knownRate(rate: number | undefined): number | undefined {
  if (rate === undefined) {
    return undefined;
  }
  if (rate > 0 && rate < Infinity) {
    return rate;
  }
  return undefined;
}

function knownDuration(durationMs: number): number {
  if (durationMs >= 0 && durationMs <= Number.MAX_SAFE_INTEGER) {
    return durationMs;
  }
  return VIDEO_LIMITS.durationMs;
}
