import {
  checkBeforeWork,
  type EncodeTarget,
  estimateBytes,
  planEncode,
  type VideoSource,
} from "./encode-target";
import { VIDEO_PROFILES, type VideoProfileName } from "./profiles";

/** A clip as the host reads it. Sizes are as displayed; any number may be unusable. */
export interface SourceClip {
  width: number;
  height: number;
  framesPerSecond: number | undefined;
  audio: "present" | "none";
  bytes: number;
  durationMs: number;
}

/** What the device can do, found by the host. */
export interface OfferOptions {
  highEncoding: "supported" | "unsupported";
}

/** Estimated output bytes per profile, and whether the High row is offered for this clip. */
export interface ProfileOffer {
  estimates: Record<VideoProfileName, number>;
  high: "offered" | "hidden";
}

/** Inputs to the High decision, computed once by offerProfiles. */
interface HighCheck {
  defaultTarget: EncodeTarget;
  source: SourceClip;
  options: OfferOptions;
  highTarget: EncodeTarget;
  sourceRate: number | undefined;
}

/**
 * Estimated output size per profile and whether High is offered. High needs a
 * device that can encode it, a source taller than the default row, a source
 * rate above High's planned rate, and a clip that passes the upload limits.
 */
export function offerProfiles(source: SourceClip, options: OfferOptions): ProfileOffer {
  const sourceRate = clipBitrate(source);
  const videoSource: VideoSource = {
    width: source.width,
    height: source.height,
    framesPerSecond: source.framesPerSecond,
    bitrate: sourceRate,
    audio: source.audio,
  };
  const durationMs = source.durationMs;
  const defaultTarget = planEncode(videoSource, { profile: VIDEO_PROFILES.default });
  const highTarget = planEncode(videoSource, { profile: VIDEO_PROFILES.high });
  const highCheck: HighCheck = { source, options, defaultTarget, highTarget, sourceRate };
  return {
    estimates: {
      default: estimateBytes(defaultTarget, { durationMs }),
      high: estimateBytes(highTarget, { durationMs }),
    },
    high: isHighOffered(highCheck) ? "offered" : "hidden",
  };
}

/** Average rate of the whole file in bits per second, or undefined when bytes or length is not a finite positive number. */
function clipBitrate(source: SourceClip): number | undefined {
  const seconds = source.durationMs / 1000;
  if (!isPositiveFinite(source.bytes) || !isPositiveFinite(seconds)) {
    return undefined;
  }
  return (source.bytes * 8) / seconds;
}

function isPositiveFinite(value: number): boolean {
  return value > 0 && value < Infinity;
}

function isHighOffered(check: HighCheck): boolean {
  const deviceCanEncode = check.options.highEncoding === "supported";
  const sourceAboveDefault = shortSide(check.source) > VIDEO_PROFILES.default.shortSide;
  const sourceRateAboveHigh = isRateAboveHigh(check);
  const passesLimits = fitsUploadLimits(check);
  // A source with a low rate steps High down to the default's picture: nothing to choose then.
  const isSharper = shortSide(check.highTarget) > shortSide(check.defaultTarget);
  const isWorthwhile = sourceAboveDefault && sourceRateAboveHigh && isSharper;
  return deviceCanEncode && isWorthwhile && passesLimits;
}

/**
 * Planned High rate (video plus audio) strictly below the source's whole-number rate.
 * The planned rate is itself capped at the source rate, so equal means no headroom.
 */
function isRateAboveHigh(check: HighCheck): boolean {
  if (check.sourceRate === undefined) {
    return false;
  }
  const plannedRate = check.highTarget.videoBitrate + check.highTarget.audioBitrate;
  return plannedRate < Math.floor(check.sourceRate);
}

function fitsUploadLimits(check: HighCheck): boolean {
  const problem = checkBeforeWork(check.highTarget, { durationMs: check.source.durationMs });
  return problem === undefined;
}

interface ShortSideSource {
  width: number;
  height: number;
}

function shortSide(source: ShortSideSource): number {
  return Math.min(source.width, source.height);
}
