import {
  checkBeforeWork,
  type EncodeTarget,
  offerProfiles,
  type PickedVideo,
  planClip,
  type ShrinkVideoArgs,
  type SourceClip,
  VIDEO_KEYFRAME_SECONDS,
  VIDEO_PROFILES,
} from "@justus/core";
import type { VideoQuality, VideoReason, VideoSizes } from "../machines/video/add-video-machine";
import { LIMIT_REASONS } from "./failure-reasons";

interface QualityOptions {
  quality: VideoQuality;
}

export function planVideo(picked: PickedVideo, options: QualityOptions): EncodeTarget {
  return planClip(toClip(picked), { profile: VIDEO_PROFILES[options.quality] });
}

/** The estimated size of each quality on offer, or why the video cannot be added at all. */
export function offerSizes(picked: PickedVideo): { sizes: VideoSizes } | { reason: VideoReason } {
  const { durationMs } = picked;
  const problem = checkBeforeWork(planVideo(picked, { quality: "default" }), { durationMs });
  if (problem) {
    return { reason: LIMIT_REASONS[problem] };
  }
  const { estimates, high } = offerProfiles(toClip(picked), {
    highEncoding: picked.canEncode.short1080 ? "supported" : "unsupported",
  });
  // A copy is never larger than the picked file, so neither is what the person is told.
  const original = picked.bytes;
  const sizes = { original, default: Math.min(estimates.default, original) };
  if (high === "hidden") {
    return { sizes };
  }
  return { sizes: { ...sizes, high: Math.min(estimates.high, original) } };
}

interface JobOptions {
  id: string;
  mode: ShrinkVideoArgs["mode"];
}

export function toShrinkArgs(target: EncodeTarget, options: JobOptions): ShrinkVideoArgs {
  return {
    ...options,
    width: target.width,
    height: target.height,
    videoBitrate: target.videoBitrate,
    audioBitrate: target.audioBitrate,
    maxFps: target.framesPerSecond,
    keyframeSeconds: VIDEO_KEYFRAME_SECONDS,
  };
}

function toClip(picked: PickedVideo): SourceClip {
  return {
    width: picked.width,
    height: picked.height,
    framesPerSecond: picked.fps > 0 ? picked.fps : undefined,
    audio: picked.audioCodec === undefined ? "none" : "present",
    bytes: picked.bytes,
    durationMs: picked.durationMs,
  };
}
