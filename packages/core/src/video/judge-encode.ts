import {
  checkFinishedSize,
  type EncodeTarget,
  knownDuration,
  maxOutputBytes,
  type ProfileOptions,
  scalePicture,
} from "./encode-target";

/** What bounds a copy: the size and length of the picked file. */
export interface EncodeSource {
  sourceBytes: number;
  durationMs: number;
}

/** An encode as the caller measured it. */
export interface FinishedEncode extends EncodeSource {
  target: EncodeTarget;
  /** Of the whole file; estimated when the encode was stopped early. */
  outputBytes: number;
  /** Counts from 1, over both qualities. */
  attempt: number;
}

export interface JudgeOptions extends ProfileOptions {
  /** The default quality's plan for the same video. Set only while High is tried. */
  fallback?: { target: EncodeTarget; profile: ProfileOptions["profile"] };
  /** "strict" when the encoder only goes over its rate once its pictures are as coarse as they get. */
  rateControl?: "strict" | "loose";
}

/** The options while High is tried. */
interface HighOptions extends JudgeOptions {
  fallback: NonNullable<JudgeOptions["fallback"]>;
}

export type EncodeVerdict =
  | { action: "keep" }
  /** `plan` is "fallback" when High gives up and the default quality takes over. */
  | { action: "retry"; plan: "same" | "fallback"; target: EncodeTarget }
  | { action: "refuse"; reason: "not-small-enough" | "too-big" };

/** A finished file can end a little before its source, by a dropped last frame. Whoever only knows the source counts on that. */
const LOST_END_MS = 500;
/** Every try costs a phone battery and minutes. */
const MAX_ATTEMPTS = 4;
/** High has this many of them, so the default still has two. */
const HIGH_ATTEMPTS = 2;
/**
 * How much of the limit the next try aims for, after the first, second and third. Early on a wrong
 * guess can be mended, and a low aim costs sharpness. The last try has to fit.
 */
const AIMS = [0.9, 0.75, 0.5] as const;
/**
 * An encoder this far over its rate is not following it: every picture is already as coarse as it
 * gets, and a lower rate changes nothing. Chrome's own was 3.6 times over with confetti, and a third
 * of the rate then saved 1%. One that follows its rate was at most 1.3 times over.
 */
const COARSEST_OVERSHOOT = 2;
/**
 * A strict encoder this far over ran out of coarseness in part of the video. With grain or water at
 * 1080 that was 3 to 11 VMAF points worse than the same rate at 720, once worse than the default;
 * one fountain lost 1 point by the change, and a fifth of its size.
 */
const STRAINED_OVERSHOOT = 1.1;

/**
 * The most bytes a copy may have. The backend checks the file against the same `maxOutputBytes`, so
 * it takes every copy within this.
 */
export function maxCopyBytes(source: EncodeSource, options: ProfileOptions): number {
  const sureLengthMs = Math.max(0, knownDuration(source.durationMs) - LOST_END_MS);
  return Math.min(
    source.sourceBytes,
    maxOutputBytes({ profile: options.profile, durationMs: sureLengthMs }),
  );
}

/**
 * What to do with a finished encode: keep it when it is within `maxCopyBytes`, try again lower a few
 * times, or refuse.
 */
export function judgeEncode(finished: FinishedEncode, options: JudgeOptions): EncodeVerdict {
  const { outputBytes, attempt } = finished;
  if (isStrained(finished, options)) {
    const { width, height } = options.fallback.target;
    return { action: "retry", plan: "same", target: { ...finished.target, width, height } };
  }
  if (outputBytes <= maxCopyBytes(finished, options)) {
    return { action: "keep" };
  }
  if (attempt < MAX_ATTEMPTS && Number.isFinite(outputBytes)) {
    return options.fallback
      ? retryHigh(finished, { ...options, fallback: options.fallback })
      : { action: "retry", plan: "same", target: lowerTarget(finished, options) };
  }
  const isTooBig = checkFinishedSize(outputBytes) === "too-big";
  return { action: "refuse", reason: isTooBig ? "too-big" : "not-small-enough" };
}

/**
 * High keeps at least the default's picture, and more rate than the default has. When that does not
 * fit either, the default quality takes over, so High never ends worse than it.
 */
function retryHigh(finished: FinishedEncode, options: HighOptions): EncodeVerdict {
  const { target, attempt } = finished;
  const { fallback } = options;
  const lower = lowerTarget(finished, options);
  if (attempt < HIGH_ATTEMPTS && lower.videoBitrate > fallback.target.videoBitrate) {
    const { width, height } = pixels(lower) < pixels(fallback.target) ? fallback.target : lower;
    return { action: "retry", plan: "same", target: { ...lower, width, height } };
  }
  /**
   * High had twice the rate and twice the limit at this picture, so the default's first try would be
   * as far over its own limit.
   */
  const isKnownTooLarge = pixels(target) === pixels(fallback.target);
  const next = isKnownTooLarge
    ? lowerTarget({ ...finished, target: fallback.target, attempt: 1 }, fallback)
    : fallback.target;
  return { action: "retry", plan: "fallback", target: next };
}

/**
 * The next encode to try, by how far this one was over. The rate comes down alone while the encoder
 * follows it, which keeps the picture. An encoder at its coarsest gets a smaller picture and keeps
 * its rate. The last try lowers both.
 */
function lowerTarget(finished: FinishedEncode, options: ProfileOptions): EncodeTarget {
  const { target, attempt } = finished;
  const aim = AIMS[attempt - 1] ?? AIMS[AIMS.length - 1];
  const share = (maxCopyBytes(finished, options) / finished.outputBytes) * aim;
  const isRateFollowed = !isCoarsest(finished);
  const isLast = attempt === MAX_ATTEMPTS - 1;
  const videoBitrate =
    isRateFollowed || isLast
      ? Math.max(1, Math.floor(target.videoBitrate * share))
      : target.videoBitrate;
  if (attempt === 1 && isRateFollowed) {
    return { ...target, videoBitrate };
  }
  const picture = scalePicture(target, { numerator: Math.sqrt(share), denominator: 1 });
  return { ...target, ...picture, videoBitrate };
}

/** Whether High is better off with the default's picture and its own rate. */
function isStrained(finished: FinishedEncode, options: JudgeOptions): options is HighOptions {
  const { fallback, rateControl } = options;
  return (
    fallback !== undefined &&
    rateControl === "strict" &&
    finished.attempt === 1 &&
    pixels(finished.target) > pixels(fallback.target) &&
    isOverRate(finished, { factor: STRAINED_OVERSHOOT })
  );
}

function isCoarsest(finished: FinishedEncode): boolean {
  return isOverRate(finished, { factor: COARSEST_OVERSHOOT });
}

interface OverRateOptions {
  /** 1.1 is a tenth over the rate asked for. */
  factor: number;
}

function isOverRate(finished: FinishedEncode, options: OverRateOptions): boolean {
  const { target, outputBytes } = finished;
  const seconds = knownDuration(finished.durationMs) / 1000;
  const videoBits = outputBytes * 8 - target.audioBitrate * seconds;
  return videoBits > target.videoBitrate * seconds * options.factor;
}

function pixels(target: EncodeTarget): number {
  return target.width * target.height;
}
