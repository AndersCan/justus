/** How a photo file stores its HDR data. */
export type HdrLayer = "iso" | "google" | "apple";

/** What an Originals album says about the untouched file of a photo. */
export interface OriginalFacts {
  v: 1;
  /** "other" is stored and passed on, never opened by anybody but the one who added it. */
  format: "jpeg" | "heic" | "png" | "webp" | "other";
  bytes: number;
  /**
   * As stored in the file, before Exif or HEIC rotation: a portrait photo is often stored lying
   * down, so on screen width and height may be swapped. Absent for "other".
   */
  width?: number;
  height?: number;
  /** "unknown": not opened, or HDR by its brightness curve (PQ, HLG) and not by a layer. */
  hdr: "yes" | "no" | "unknown";
  /** Present exactly when hdr is "yes". */
  hdrLayers?: HdrLayer[];
}

export const MAX_ORIGINAL_BYTES = 100 * 1024 * 1024;
export const MAX_ORIGINAL_PIXELS = 250_000_000;
export const MAX_ORIGINAL_SIDE = 30_000;
