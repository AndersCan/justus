import type { ReadBytes } from "../video/mp4/read-exactly";
import { inspectPhoto } from "./inspect-photo";
import { isCleanSegment } from "./inspect/clean-segments";
import { createHeaderReader, type HeaderReader, type OffsetOptions } from "./inspect/header-reader";
import { readJpegFile } from "./inspect/inspect-jpeg";
import { findScanEnd, hasPictureAt, MARKER, nextSegment } from "./inspect/jpeg-segments";
import type { OriginalFacts } from "./original-facts";

export interface IsCleanConvertedOptions {
  size: number;
  /** Of the converted picture, or of the original: turning a photo upright may swap its sides. */
  width: number;
  height: number;
  /** Of the original. "yes" asks for a layer in the converted file too. */
  hdr: OriginalFacts["hdr"];
}

const MAX_PARTS = 2000;
const WINDOW_BYTES = 1024;

/**
 * Whether a JPEG somebody made from an original may be shown as the photo: the right size, HDR
 * kept, and nothing about place, time or camera in any picture inside, in all parts where cameras and
 * editors write it. Text inside the words of a gain map, a colour profile or the picture data itself is
 * not looked at. Reads the whole file, so that no picture stays unseen. False when a read fails.
 *
 * Whoever writes such a file must leave these out of every picture in it, the HDR layer too:
 * - Exif tags other than those for drawing (orientation, resolution, colour), Exif thumbnails, and
 *   what an editor leaves behind in the block when it only drops a tag;
 * - XMP with any vocabulary but those of gain maps, or with comments;
 * - comments, Photoshop data and every other kind of segment that drawing does not need;
 * - a film, a picture no list names, or any bytes before, between or after the pictures.
 */
export async function isCleanConverted(
  readRange: ReadBytes,
  options: IsCleanConvertedOptions,
): Promise<boolean> {
  const { size } = options;
  const photo = await inspectPhoto(readRange, { size });
  if (!photo.ok || photo.maybeMotion) return false;
  if (!isAskedPicture(photo.facts, options)) return false;
  const reader = createHeaderReader(readRange, {
    size,
    // The headers, then the whole file; each part may fetch a window of its own.
    maxBytes: size * 2 + MAX_PARTS * WINDOW_BYTES,
    maxScanBytes: size * 2,
    maxParts: MAX_PARTS,
    windowBytes: WINDOW_BYTES,
  });
  const file = await readJpegFile(reader);
  if (file === undefined) return false;
  const starts = await findCleanPictures(reader);
  const listed = [file.main, ...file.inner].map((picture) => picture.offset);
  // A picture that this does not find in a list went past the limits on size.
  return starts.size === listed.length && listed.every((offset) => starts.has(offset));
}

function isAskedPicture(facts: OriginalFacts, options: IsCleanConvertedOptions): boolean {
  const { width, height } = options;
  if (facts.format !== "jpeg") return false;
  const isUpright = facts.width === width && facts.height === height;
  const isTurned = facts.width === height && facts.height === width;
  const isHdrKept = options.hdr !== "yes" || facts.hdr === "yes";
  return isHdrKept && (isUpright || isTurned);
}

/** Where each picture starts. Empty unless clean pictures fill the file from start to end. */
async function findCleanPictures(reader: HeaderReader): Promise<Set<number>> {
  const starts = new Set<number>();
  let cursor = 0;
  while (cursor < reader.size) {
    const end = (await hasPictureAt(reader, { offset: cursor }))
      ? await findCleanEnd(reader, { offset: cursor })
      : undefined;
    if (end === undefined) return new Set();
    starts.add(cursor);
    cursor = end;
  }
  return starts;
}

/** Where the picture that starts here ends. undefined when it is damaged or not clean. */
async function findCleanEnd(
  reader: HeaderReader,
  options: OffsetOptions,
): Promise<number | undefined> {
  let segment = await nextSegment(reader, { offset: options.offset + 2 });
  while (segment !== undefined) {
    if (segment.marker === MARKER.endOfPicture) return segment.end;
    if (segment.marker === MARKER.startOfPicture) return undefined;
    if (!(await isCleanSegment(reader, segment))) return undefined;
    const isScan = segment.marker === MARKER.startOfScan;
    const next = isScan
      ? await findScanEnd(reader, { offset: segment.end, budget: "header" })
      : segment.end;
    segment = next === undefined ? undefined : await nextSegment(reader, { offset: next });
  }
  return undefined;
}
