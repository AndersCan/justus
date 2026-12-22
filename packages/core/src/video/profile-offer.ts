import { checkBeforeWork, estimateBytes, planEncode } from "./encode-target";
import type { EncodeTarget, ProfileOptions, VideoSource } from "./encode-target";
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

/**
 * Estimated output size per profile and whether High is offered. High needs a
 * device that can encode it, a source taller than the default row, a source
 * rate above High's planned rate, and a clip that passes the upload limits.
 */
export function offerProfiles(source: SourceClip, options: OfferOptions): ProfileOffer {
  const sourceRate = clipBitrate(source);
  const durationMs = source.durationMs;
  const defaultTarget = planClip(source, { profile: VIDEO_PROFILES.default });
  const highTarget = planClip(source, { profile: VIDEO_PROFILES.high });
  const canEncodeHigh = options.highEncoding === "supported";
  const isAboveDefault = shortSide(source) > VIDEO_PROFILES.default.shortSide;
  // A source with a low rate steps High down to the default's picture: nothing to choose then.
  const isSharper = shortSide(highTarget) > shortSide(defaultTarget);
  // The planned rate is itself capped at the source rate, so an equal rate means no headroom.
  const highRate = highTarget.videoBitrate + highTarget.audioBitrate;
  const hasHeadroom = sourceRate !== undefined && highRate < Math.floor(sourceRate);
  const isWorthwhile = isAboveDefault && isSharper && hasHeadroom;
  const passesLimits = checkBeforeWork(highTarget, { durationMs }) === undefined;
  return {
    estimates: {
      default: estimateBytes(defaultTarget, { durationMs }),
      high: estimateBytes(highTarget, { durationMs }),
    },
    high: canEncodeHigh && isWorthwhile && passesLimits ? "offered" : "hidden",
  };
}

/** What to encode a clip to for one profile. The offer's estimates are made from the same targets. */
export function planClip(source: SourceClip, options: ProfileOptions): EncodeTarget {
  const videoSource: VideoSource = {
    width: source.width,
    height: source.height,
    framesPerSecond: source.framesPerSecond,
    bitrate: clipBitrate(source),
    audio: source.audio,
  };
  return planEncode(videoSource, options);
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

interface ShortSideSource {
  width: number;
  height: number;
}

function shortSide(source: ShortSideSource): number {
  return Math.min(source.width, source.height);
}
