import type { PickedVideo } from "../media/video-encoder";
import { FRAME_RATE_TOLERANCE, MAX_KEYFRAME_GAP_MS } from "./check-format";
import { checkFinishedSize, maxOutputBytes } from "./encode-target";
import { VIDEO_LIMITS, type VideoProfile } from "./profiles";

/** The profile the delivered copy must fit. */
export interface PickedFitOptions {
  profile: VideoProfile;
}

/**
 * Whether a phone should try to copy the picked file instead of encoding it. The page cannot read
 * that file, so this goes by what the phone reported. The validator reads the finished copy and
 * can still refuse it, for example for its H.264 profile. A fact the phone did not know means no.
 */
export function looksCopyable(picked: PickedVideo, options: PickedFitOptions): boolean {
  return (
    picked.codec === "h264" &&
    !picked.hdr &&
    !picked.hasTrimEdit &&
    hasDeliverySound(picked) &&
    hasDeliveryPicture(picked, options) &&
    hasDeliverySize(picked, options)
  );
}

function hasDeliverySound(picked: PickedVideo): boolean {
  if (picked.audioCodec === undefined) {
    return true;
  }
  return picked.audioCodec === "aac" && (picked.audioChannels === 1 || picked.audioChannels === 2);
}

function hasDeliveryPicture(picked: PickedVideo, options: PickedFitOptions): boolean {
  const { width, height, fps, keyframeGapMs = Infinity } = picked;
  const { profile } = options;
  const hasEvenSides = width % 2 === 0 && height % 2 === 0;
  const isSmallEnough =
    Math.min(width, height) <= profile.shortSide && Math.max(width, height) <= profile.longSide;
  const isSlowEnough = fps > 0 && fps <= profile.framesPerSecond * FRAME_RATE_TOLERANCE;
  return hasEvenSides && isSmallEnough && isSlowEnough && keyframeGapMs <= MAX_KEYFRAME_GAP_MS;
}

function hasDeliverySize(picked: PickedVideo, options: PickedFitOptions): boolean {
  const { bytes, durationMs } = picked;
  return (
    durationMs > 0 &&
    durationMs <= VIDEO_LIMITS.durationMs &&
    checkFinishedSize(bytes) === undefined &&
    bytes <= maxOutputBytes(picked, options)
  );
}
