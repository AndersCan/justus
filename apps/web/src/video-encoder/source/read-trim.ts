import { EncoderError } from "../encoder-error";

export interface TrimRange {
  /** Where the shown footage starts, in media time. */
  startSeconds: number;
  /** Where the shown footage ends, in media time. */
  endSeconds: number;
  /** How long a player waits before this track starts. */
  delaySeconds: number;
}

/** A track with no trim has no entry at all. */
export type TrackTrim = TrimRange | "complex";

/** Reads `length` bytes at `start`. Must return exactly that many. */
export type ReadBytes = (start: number, length: number) => Promise<Uint8Array>;

export interface ReadTrimOptions {
  size: number;
}

const KNOWN_TOP_LEVEL_BOXES = new Set([
  "ftyp",
  "moov",
  "mdat",
  "free",
  "skip",
  "wide",
  "pnot",
  "uuid",
  "styp",
  "sidx",
  "moof",
  "meta",
]);
/** Only the header of a top-level box is read, so a large mdat is never loaded. */
const TOP_LEVEL_HEADER_BYTES = 16;
const MAX_HEADER_BYTES = 16;
/** The boxes that hold the video. Another one may be cut off without a loss. */
const FOOTAGE_BOXES = new Set(["moov", "mdat", "moof"]);
/** The length of a box that says it runs to the end of the file. */
const OPEN_END = Number.MAX_SAFE_INTEGER;
const MALFORMED = "malformed MP4 box structure";

interface ParseHeaderOptions {
  offset: number;
  limit: number;
}

interface ParseLargeHeaderOptions {
  offset: number;
  limit: number;
  type: string;
}

interface TrimOfEditsOptions {
  mediaTimescale: number;
  movieTimescale: number;
}

interface ReadEditOptions {
  offset: number;
  version: number;
}

interface ReadU32Options {
  offset: number;
  limit: number;
}

interface BoxHeader {
  type: string;
  headerBytes: number;
  /** Whole box, header included. */
  length: number;
}

interface Child {
  type: string;
  payload: Uint8Array;
}

interface EditEntry {
  segmentDuration: number;
  mediaTime: number;
  rateInteger: number;
  rateFraction: number;
}

/**
 * Finds the footage a player shows for each track, from the `elst` edit lists in `moov`. Refuses a
 * file that ends inside a box: it was cut off, and its index may still promise the whole video.
 * Reads box headers and `moov` only. A file that is not MP4 has no trims: the map is empty.
 */
export async function readTrim(
  readBytes: ReadBytes,
  options: ReadTrimOptions,
): Promise<Map<number, TrackTrim>> {
  const moov = await findMoov(readBytes, options.size);
  if (!moov) {
    return new Map();
  }
  const moovBytes = await readBytes(moov.start + moov.headerBytes, moov.length - moov.headerBytes);
  return trimsFromMoov(moovBytes);
}

async function findMoov(
  readBytes: ReadBytes,
  size: number,
): Promise<{ start: number; headerBytes: number; length: number } | undefined> {
  let moov: { start: number; headerBytes: number; length: number } | undefined;
  let offset = 0;
  while (offset < size) {
    const wanted = Math.min(TOP_LEVEL_HEADER_BYTES, size - offset);
    const head = await readBytes(offset, wanted);
    if (offset === 0 && !isKnownFirstBox(head)) {
      return undefined;
    }
    const isBox = isBoxStart(head) || isUnlistedBox(head);
    if (moov && !isBox) {
      return moov;
    }
    const header = parseHeader(head, { offset: 0, limit: OPEN_END });
    const length = header.length === OPEN_END ? size - offset : header.length;
    if (offset + length > size) {
      if (moov && !FOOTAGE_BOXES.has(header.type)) {
        return moov;
      }
      throw new EncoderError("unreadable", `cut off in ${header.type}`);
    }
    if (header.type === "moov") {
      moov ??= { start: offset, headerBytes: header.headerBytes, length };
    }
    offset += length;
  }
  return moov;
}

/** Some cameras leave bytes after the last box, which every player skips. */
function isBoxStart(head: Uint8Array): boolean {
  return head.length >= 8 && KNOWN_TOP_LEVEL_BOXES.has(ascii(head, 4));
}

/** A box this list does not name still has a length, and the footage can come after it. */
function isUnlistedBox(head: Uint8Array): boolean {
  if (head.length < 8 || !/^[\u0020-\u007e\u00a9]{4}$/u.test(ascii(head, 4))) {
    return false;
  }
  try {
    parseHeader(head, { offset: 0, limit: OPEN_END });
    return true;
  } catch {
    return false;
  }
}

function isKnownFirstBox(head: Uint8Array): boolean {
  if (head.length < 8) {
    return false;
  }
  return KNOWN_TOP_LEVEL_BOXES.has(ascii(head, 4));
}

function parseHeader(bytes: Uint8Array, options: ParseHeaderOptions): BoxHeader {
  const { offset, limit } = options;
  if (bytes.length - offset < 8 || limit - offset < 8) {
    throw new EncoderError("unsupported-source", MALFORMED);
  }
  const view = viewOf(bytes);
  const type = ascii(bytes, offset + 4);
  const size32 = view.getUint32(offset);
  if (size32 === 0) {
    return { type, headerBytes: 8, length: limit - offset };
  }
  if (size32 === 1) {
    return parseLargeHeader(bytes, { offset, limit, type });
  }
  if (size32 < 8 || size32 > limit - offset) {
    throw new EncoderError("unsupported-source", MALFORMED);
  }
  return { type, headerBytes: 8, length: size32 };
}

function parseLargeHeader(bytes: Uint8Array, options: ParseLargeHeaderOptions): BoxHeader {
  const { offset, limit, type } = options;
  if (bytes.length - offset < MAX_HEADER_BYTES || limit - offset < MAX_HEADER_BYTES) {
    throw new EncoderError("unsupported-source", MALFORMED);
  }
  const largeSize = viewOf(bytes).getBigUint64(offset + 8);
  if (largeSize < BigInt(MAX_HEADER_BYTES) || largeSize > BigInt(limit - offset)) {
    throw new EncoderError("unsupported-source", MALFORMED);
  }
  return { type, headerBytes: MAX_HEADER_BYTES, length: Number(largeSize) };
}

function children(bytes: Uint8Array): Child[] {
  const boxes: Child[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const header = parseHeader(bytes, { offset, limit: bytes.length });
    const payloadStart = offset + header.headerBytes;
    boxes.push({
      type: header.type,
      payload: bytes.subarray(payloadStart, offset + header.length),
    });
    offset += header.length;
  }
  return boxes;
}

function trimsFromMoov(moovBytes: Uint8Array): Map<number, TrackTrim> {
  const boxes = children(moovBytes);
  const movieTimescale = timescaleOf(findChild(boxes, "mvhd"));
  const trims = new Map<number, TrackTrim>();
  for (const track of boxes.filter((box) => box.type === "trak")) {
    const trimmed = trimOfTrack(children(track.payload), movieTimescale);
    if (trimmed) {
      trims.set(trimmed.trackId, trimmed.trim);
    }
  }
  return trims;
}

function trimOfTrack(
  boxes: Child[],
  movieTimescale: number,
): { trackId: number; trim: TrackTrim } | undefined {
  const trackId = trackIdOf(findChild(boxes, "tkhd"));
  const mediaBoxes = children(findChild(boxes, "mdia")?.payload ?? new Uint8Array());
  const mediaTimescale = timescaleOf(findChild(mediaBoxes, "mdhd"));
  const edits = findChild(children(findChild(boxes, "edts")?.payload ?? new Uint8Array()), "elst");
  if (!edits) {
    return undefined;
  }
  const trim = trimOfEdits(readEdits(edits), { mediaTimescale, movieTimescale });
  return trim ? { trackId, trim } : undefined;
}

function trimOfEdits(entries: EditEntry[], options: TrimOfEditsOptions): TrackTrim | undefined {
  const { mediaTimescale, movieTimescale } = options;
  // An empty edit (media time -1) only delays the start, so it is not footage to hide.
  const realEdits = entries.filter((entry) => entry.mediaTime >= 0);
  if (realEdits.length === 0) {
    return undefined;
  }
  const [only] = realEdits;
  if (realEdits.length > 1 || !only || only.rateInteger !== 1 || only.rateFraction !== 0) {
    return "complex";
  }
  if (mediaTimescale <= 0 || movieTimescale <= 0) {
    throw new EncoderError("unsupported-source", MALFORMED);
  }
  const startSeconds = only.mediaTime / mediaTimescale;
  // A fragmented file writes 0: its edit has no end.
  const shownSeconds =
    only.segmentDuration === 0 ? Infinity : only.segmentDuration / movieTimescale;
  const waits = entries.slice(0, entries.indexOf(only));
  const delay = waits.reduce((sum, wait) => sum + wait.segmentDuration, 0);
  return {
    startSeconds,
    endSeconds: startSeconds + shownSeconds,
    delaySeconds: delay / movieTimescale,
  };
}

function readEdits(elst: Child): EditEntry[] {
  const bytes = elst.payload;
  const version = bytes[0] ?? 0;
  const view = viewOf(bytes);
  const entrySize = version === 1 ? 20 : 12;
  const count = readU32(view, { offset: 4, limit: bytes.length });
  const entries: EditEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    const offset = 8 + index * entrySize;
    if (offset + entrySize > bytes.length) {
      throw new EncoderError("unsupported-source", MALFORMED);
    }
    entries.push(readEdit(view, { offset, version }));
  }
  return entries;
}

function readEdit(view: DataView, options: ReadEditOptions): EditEntry {
  const { offset, version } = options;
  if (version === 1) {
    return {
      segmentDuration: Number(view.getBigUint64(offset)),
      mediaTime: Number(view.getBigInt64(offset + 8)),
      rateInteger: view.getInt16(offset + 16),
      rateFraction: view.getInt16(offset + 18),
    };
  }
  return {
    segmentDuration: view.getUint32(offset),
    mediaTime: view.getInt32(offset + 4),
    rateInteger: view.getInt16(offset + 8),
    rateFraction: view.getInt16(offset + 10),
  };
}

/** Timescale of `mvhd` or `mdhd`: the field sits after the creation and modification times. */
function timescaleOf(box: Child | undefined): number {
  if (!box) {
    return 0;
  }
  const offset = box.payload[0] === 1 ? 20 : 12;
  return readU32(viewOf(box.payload), { offset, limit: box.payload.length });
}

function trackIdOf(box: Child | undefined): number {
  if (!box) {
    throw new EncoderError("unsupported-source", MALFORMED);
  }
  const offset = box.payload[0] === 1 ? 20 : 12;
  return readU32(viewOf(box.payload), { offset, limit: box.payload.length });
}

function findChild(boxes: Child[], type: string): Child | undefined {
  return boxes.find((box) => box.type === type);
}

function readU32(view: DataView, options: ReadU32Options): number {
  const { offset, limit } = options;
  if (offset + 4 > limit) {
    throw new EncoderError("unsupported-source", MALFORMED);
  }
  return view.getUint32(offset);
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function ascii(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}
