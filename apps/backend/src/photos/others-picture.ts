import { inspectPhoto, type ReadBytes } from "@justus/core";
import { type FileAt, readerOfFile } from "../originals/format-check.ts";
import type { Files } from "../ports/files.ts";

/** How large a picture somebody else sent may be before a page draws it. */
export interface PictureLimit {
  bytes: number;
  /** Of the longest side. */
  side: number;
  pixels: number;
  /** Our apps make JPEGs only; the file of a camera can be of another kind. */
  isJpeg: boolean;
}

const MOST_BYTES = 50 * 1024 * 1024;

/** Each leaves room above what every version of our apps has made. */
export const PICTURE_LIMITS = {
  /** Made 256 px wide. */
  profile: { bytes: 48 * 1024, side: 1_024, pixels: 1_024 ** 2, isJpeg: true },
  /** Also a video's poster. Made with a longest side of 640 px. */
  grid: { bytes: 512 * 1024, side: 1_024, pixels: 1_024 ** 2, isJpeg: true },
  /** The full photo of an album of smaller copies. Made with a longest side of 2560 px. */
  full: { bytes: MOST_BYTES, side: 4_096, pixels: 4_096 ** 2, isJpeg: true },
  /** A photo without a grid picture is the camera's own file, as version 0.1 shared it. */
  camera: { bytes: MOST_BYTES, side: 30_000, pixels: 64_000_000, isJpeg: false },
  /**
   * The same file in a grid, where dozens are drawn at once. Most phones make 12 to 16 megapixels. A JPEG is decoded
   * near the size it is drawn at; a PNG or WebP takes four bytes for each of its pixels.
   */
  cameraInGrid: { bytes: 16 * 1024 * 1024, side: 8_192, pixels: 4_096 ** 2, isJpeg: true },
} satisfies Record<string, PictureLimit>;

export interface CheckPictureOptions {
  size: number;
  limit: PictureLimit;
}

/** "unread" says nothing about the picture: the read failed. */
export type CheckedPicture = "good" | "refused" | "unread";

/** Reads the real size from the picture itself, before a decoder gets it. What cannot be measured is refused. */
export async function checkPicture(
  read: ReadBytes,
  options: CheckPictureOptions,
): Promise<CheckedPicture> {
  const { size, limit } = options;
  if (size > limit.bytes) return "refused";
  const picture = await inspectPhoto(read, { size });
  if (!picture.ok) return picture.why === "unreadable" ? "unread" : "refused";
  const { format, width = 0, height = 0 } = picture.facts;
  const isKnown = limit.isJpeg ? format === "jpeg" : format !== "other";
  const isSmall = Math.max(width, height) <= limit.side && picture.codedPixels <= limit.pixels;
  return isKnown && isSmall ? "good" : "refused";
}

export interface CheckPictureFileOptions extends FileAt {
  limit: PictureLimit;
}

/** The same for a file on this phone. */
export function checkPictureFile(
  files: Files,
  options: CheckPictureFileOptions,
): Promise<CheckedPicture> {
  const { size } = files.statSync(options.path);
  return checkPicture(readerOfFile(files, options), { size, limit: options.limit });
}
