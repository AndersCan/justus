import type { PickedTracks } from "./check-format";
import type { AudioTrack, VideoTrack } from "./mp4/parse-track";
import type { ChunkRange } from "./mp4/chunk-ranges";
import { chunkRanges } from "./mp4/chunk-ranges";
import type { Movie } from "./mp4/parse-movie";
import type { VideoFile } from "./mp4/read-exactly";
import { readExactly } from "./mp4/read-exactly";

/** Most bytes that may be read and checked for zeros. */
const MAX_HIDDEN_BYTES = 1024 * 1024;

/** Most gaps between used chunks. More gaps than this is treated as hidden data. */
const MAX_GAPS = 256;

/** Read size for each zero check, so one large gap never becomes one large buffer. */
const READ_PIECE_BYTES = 64 * 1024;

/** What the file holds that no chosen track uses. */
export interface HiddenDataOptions {
  movie: Movie;
  picked: PickedTracks;
}

/**
 * Finds bytes in the file that no chosen track plays: GPS samples of a removed track stay in mdat.
 * Structure is checked before any read; the byte reads only run once the layout is sound.
 */
export async function findHiddenData(
  file: VideoFile,
  options: HiddenDataOptions,
): Promise<"malformed" | "hidden-data" | "unreadable" | "truncated" | undefined> {
  const used = collectUsedRanges(options.picked);
  if (used === undefined) {
    return "malformed";
  }
  const gaps = findGaps(options.movie.mediaRanges, { used });
  if (gaps === undefined) {
    return "malformed";
  }
  if (gaps.length > MAX_GAPS) {
    return "hidden-data";
  }
  const spares = options.movie.spareRanges;
  const hasBadSpare = spares.some((range) => !isSoundRange(range));
  if (hasBadSpare) {
    return "malformed";
  }
  const readRanges = [...gaps, ...spares];
  const isPastEnd = readRanges.some((range) => range.end > file.size);
  if (isPastEnd) {
    return "truncated";
  }
  if (totalLength(readRanges) > MAX_HIDDEN_BYTES) {
    return "hidden-data";
  }
  for (const bytes of options.movie.indexSpare) {
    if (!isAllZero(bytes)) {
      return "hidden-data";
    }
  }
  for (const range of readRanges) {
    const outcome = await checkRangeIsZero(file, range);
    if (outcome !== undefined) {
      return outcome;
    }
  }
  return undefined;
}

/** True when the range has safe integer bounds in order. */
function isSoundRange(range: ChunkRange): boolean {
  const isSafe = Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end);
  const isOrdered = range.start >= 0 && range.start <= range.end;
  return isSafe && isOrdered;
}

/** Chunk ranges of the picked video and audio tracks, sorted once by start. Empty ranges are dropped. */
function collectUsedRanges(picked: PickedTracks): ChunkRange[] | undefined {
  const tracks: (VideoTrack | AudioTrack)[] =
    picked.audio === undefined ? [picked.video] : [picked.video, picked.audio];
  const used: ChunkRange[] = [];
  for (const track of tracks) {
    const ranges = chunkRanges(track.table);
    if (ranges === undefined) {
      return undefined;
    }
    for (const range of ranges) {
      if (!isSoundRange(range)) {
        return undefined;
      }
      if (range.start < range.end) {
        used.push(range);
      }
    }
  }
  used.sort((first, second) => first.start - second.start);
  return used;
}

/** Used chunk ranges, sorted by start. */
interface FindGapsOptions {
  used: ChunkRange[];
}

/**
 * The bytes of each media range that no used chunk covers. Undefined when a chunk is not inside a
 * media range, or two chunks overlap. Both lists are in file order.
 */
function findGaps(mediaRanges: ChunkRange[], options: FindGapsOptions): ChunkRange[] | undefined {
  const used = options.used;
  const gaps: ChunkRange[] = [];
  let usedIndex = 0;
  for (const media of mediaRanges) {
    if (!isSoundRange(media)) {
      return undefined;
    }
    let cursor = media.start;
    let chunk = used[usedIndex];
    while (chunk !== undefined && chunk.start < media.end) {
      if (chunk.start < cursor || chunk.end > media.end) {
        return undefined;
      }
      if (chunk.start > cursor) {
        gaps.push({ start: cursor, end: chunk.start });
      }
      cursor = chunk.end;
      usedIndex += 1;
      chunk = used[usedIndex];
    }
    if (cursor < media.end) {
      gaps.push({ start: cursor, end: media.end });
    }
  }
  return usedIndex === used.length ? gaps : undefined;
}

/** Sum of range lengths. Ranges are already bounded by the file size. */
function totalLength(ranges: ChunkRange[]): number {
  let total = 0;
  for (const range of ranges) {
    total += range.end - range.start;
  }
  return total;
}

/** True when every byte is zero. */
function isAllZero(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte !== 0) {
      return false;
    }
  }
  return true;
}

/** Reads a range one piece at a time. Undefined when all zero, else the outcome to return. */
async function checkRangeIsZero(
  file: VideoFile,
  range: ChunkRange,
): Promise<"hidden-data" | "unreadable" | "truncated" | undefined> {
  let offset = range.start;
  while (offset < range.end) {
    const length = Math.min(READ_PIECE_BYTES, range.end - offset);
    const bytes = await readExactly(file, { offset, length });
    if (bytes === "unreadable" || bytes === "truncated") {
      return bytes;
    }
    if (!isAllZero(bytes)) {
      return "hidden-data";
    }
    offset += length;
  }
  return undefined;
}
