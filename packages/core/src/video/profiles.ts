/** One output quality. Sizes are in pixels, rates in bits per second. */
export interface VideoProfile {
  shortSide: number;
  longSide: number;
  framesPerSecond: number;
  /** At the full shortSide x longSide picture; smaller pictures get a proportional share. */
  videoBitrate: number;
  audioBitrate: number;
  /** Short sides to fall back to when the rate is too low, high to low. */
  steps: readonly number[];
  /** Video bits per pixel per frame below which a smaller step is tried. Provisional. */
  minBitsPerPixel: number;
}

/** The quality table. Every profile number is written here and nowhere else. */
export const VIDEO_PROFILES = {
  default: {
    shortSide: 720,
    longSide: 1280,
    framesPerSecond: 30,
    videoBitrate: 2_500_000,
    audioBitrate: 96_000,
    steps: [720, 540, 480, 360],
    minBitsPerPixel: 0.045,
  },
  high: {
    shortSide: 1080,
    longSide: 1920,
    framesPerSecond: 30,
    videoBitrate: 5_000_000,
    audioBitrate: 96_000,
    steps: [1080, 720, 540, 480, 360],
    minBitsPerPixel: 0.045,
  },
} as const satisfies Record<string, VideoProfile>;

/** Name of a row in VIDEO_PROFILES. */
export type VideoProfileName = keyof typeof VIDEO_PROFILES;

/**
 * Limits on a clip accepted for upload. Phones that run out of space refuse a video by themselves, so the
 * size only has to stay under the 4 GB from which not every muxer and player handles an MP4: over three
 * hours at the default profile. Every member's phone fetches the poster, so its limit is close to what the encoders make: 10 to 70 kB for a real frame, 311 kB
 * for a 640 x 640 picture of pure noise in Chrome.
 */
export const VIDEO_LIMITS = {
  bytes: 4_000_000_000,
  posterBytes: 512 * 1024,
} as const;

/** From here up the person who adds a video is told that it is large. Justus 1.2.1 and older fetch nothing larger. */
export const LARGE_VIDEO_BYTES = 250_000_000;

/** Time between two keyframes that every encode asks for. */
export const VIDEO_KEYFRAME_SECONDS = 2;

/**
 * The profile a name refers to, or undefined. The name comes from a file as text,
 * so only the table's own keys count: inherited names such as "toString" give undefined.
 */
export function findVideoProfile(name: unknown): VideoProfile | undefined {
  return isVideoProfileName(name) ? VIDEO_PROFILES[name] : undefined;
}

/** Whether a value names a row of VIDEO_PROFILES. */
export function isVideoProfileName(name: unknown): name is VideoProfileName {
  return typeof name === "string" && Object.hasOwn(VIDEO_PROFILES, name);
}
