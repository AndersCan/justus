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

/** A clip's picture and length. */
export interface Clip extends Picture {
  durationMs: number;
}

/** The profile the planning uses. */
export interface ProfileOptions {
  profile: VideoProfile;
}

/** A clip length in milliseconds. */
export interface DurationOptions {
  durationMs: number;
}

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
  /** Counts from 1. */
  attempt: number;
}

export type LimitProblem = "too-long" | "too-big";

export type EncodeVerdict =
  | { action: "keep" }
  | { action: "retry"; target: EncodeTarget }
  | { action: "refuse"; reason: "larger-than-source" | "too-big" };

/** Everything one plan needs, computed once. */
interface PlanContext extends ProfileOptions {
  source: VideoSource;
  framesPerSecond: number;
}

const MAX_SIDE = 16_384;
/** Room for the index and for a short, noisy clip whose encoder needs a moment to settle on its rate. */
const FIXED_ALLOWANCE_BYTES = 262_144;
const SIZE_SAFETY_FACTOR = 1.1;
/** A small clip leaves an encoder little room, so the first corrections can still come out larger. */
const MAX_ATTEMPTS = 4;
/** Aims below the source, since an encoder that overshot once is likely to do so again. */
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
 * Upper bound on a clip's output size at this profile: video and audio rate over
 * its length, with a 10% margin and a fixed allowance. An unusable length is
 * budgeted as the longest clip the limits allow.
 */
export function maxOutputBytes(clip: Clip, options: ProfileOptions): number {
  const seconds = knownDuration(clip.durationMs) / 1000;
  const totalRate = scaledVideoBitrate(clip, options) + options.profile.audioBitrate;
  return Math.floor(((totalRate * seconds) / 8) * SIZE_SAFETY_FACTOR + FIXED_ALLOWANCE_BYTES);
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
 * What to do with a finished encode: keep it when it is not larger than the
 * source, retry with a lower rate a few times, or refuse. Too big is refused
 * first.
 */
export function judgeEncode(finished: FinishedEncode, options: ProfileOptions): EncodeVerdict {
  if (checkFinishedSize(finished.outputBytes) === "too-big") {
    return { action: "refuse", reason: "too-big" };
  }
  if (finished.outputBytes <= finished.sourceBytes) {
    return { action: "keep" };
  }
  if (finished.attempt >= MAX_ATTEMPTS) {
    return { action: "refuse", reason: "larger-than-source" };
  }
  return { action: "retry", target: lowerTarget(finished, options) };
}

/** The same shape one step lower. The video rate falls with the pixels, and by at least as much as the file was too large. */
function lowerTarget(finished: FinishedEncode, options: ProfileOptions): EncodeTarget {
  const { target } = finished;
  const targetShort = Math.min(target.width, target.height);
  const step = nextStepBelow(targetShort, options);
  const scale = step === undefined ? SMALL_STEP : { numerator: step, denominator: targetShort };
  const picture = scalePicture(target, scale);
  const pixelShare = (picture.width * picture.height) / (target.width * target.height);
  const sizeShare = (finished.sourceBytes / finished.outputBytes) * RETRY_AIM;
  const videoBitrate = Math.max(
    1,
    Math.floor(target.videoBitrate * Math.min(pixelShare, sizeShare)),
  );
  return {
    width: picture.width,
    height: picture.height,
    framesPerSecond: target.framesPerSecond,
    videoBitrate,
    audioBitrate: target.audioBitrate,
  };
}

function nextStepBelow(shortSide: number, options: ProfileOptions): number | undefined {
  for (const step of options.profile.steps) {
    if (step < shortSide) {
      return step;
    }
  }
  return undefined;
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
