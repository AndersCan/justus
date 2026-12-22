import { readU16, readU32, readU64, readU8 } from "./byte-fields";

export type Rotation = 0 | 90 | 180 | 270;

/** Facts from a tkhd box. Width and height are in pixels. */
export interface TrackHeader {
  rotation: Rotation | undefined;
  width: number;
  height: number;
}

/** Facts from an mvhd box. A zero timescale is never returned. */
export interface TimedHeader {
  timescale: number;
  rotation: Rotation | undefined;
  durationMs: number;
}

/** Time hidden at the start, at the end, and before the first real edit, in milliseconds. */
export interface TrackEdit {
  startMs: number;
  endMs: number;
  emptyMs: number;
}

/** When the first picture shows, how long all pictures take in media timescale, and both timescales for the edit list. */
export interface EditOptions {
  firstOffset: number;
  duration: number;
  timescale: number;
  movieTimescale: number;
}

interface SignedOptions {
  offset: number;
}

interface RotationOptions {
  offset: number;
}

interface VersionOptions {
  lengths: readonly number[];
}

interface MediaTimeOptions {
  offset: number;
  version: number;
}

const UNIT = 0x10000;
const UNIT_W = 0x40000000;
const SIGN_BIT = 0x80000000;
const ALL_ONES = 0xffffffff;
const TWO_TO_THE_THIRTY_TWO = 4294967296;
const MATRIX_BYTES = 36;
const EMPTY_TIME = -1;
const MILLISECONDS = 1000;
const EDIT_HEADER_BYTES = 8;
const TKHD_LENGTHS = [84, 96];
const MVHD_LENGTHS = [100, 112];
const MDHD_LENGTHS = [24, 36];

// Matrix cells a,b,c,d in 16.16 (UNIT = 65536) mapped to a quarter turn.
const ROTATION_BY_CELLS: Readonly<Record<string, Rotation>> = {
  "65536,0,0,65536": 0,
  "0,65536,-65536,0": 90,
  "-65536,0,0,-65536": 180,
  "0,-65536,65536,0": 270,
};

/** Reads a 32-bit two's complement value. */
function readSigned(bytes: Uint8Array, options: SignedOptions): number {
  const raw = readU32(bytes, options.offset);
  return raw >= SIGN_BIT ? raw - TWO_TO_THE_THIRTY_TWO : raw;
}

/** Reads the 36-byte matrix at offset. Mirrors, scales, skews and perspective give undefined; x and y are ignored. */
export function readRotation(bytes: Uint8Array, options: RotationOptions): Rotation | undefined {
  const { offset } = options;
  const cellA = readSigned(bytes, { offset });
  const cellB = readSigned(bytes, { offset: offset + 4 });
  const perspectiveU = readSigned(bytes, { offset: offset + 8 });
  const cellC = readSigned(bytes, { offset: offset + 12 });
  const cellD = readSigned(bytes, { offset: offset + 16 });
  const perspectiveV = readSigned(bytes, { offset: offset + 20 });
  const perspectiveW = readSigned(bytes, { offset: offset + 32 });
  const isPlanar = perspectiveU === 0 && perspectiveV === 0;
  if (!isPlanar || perspectiveW !== UNIT_W) {
    return undefined;
  }
  return ROTATION_BY_CELLS[[cellA, cellB, cellC, cellD].join(",")];
}

/** Version 0 or 1 when the payload length is exact for that version; otherwise undefined. */
function exactVersion(payload: Uint8Array, options: VersionOptions): number | undefined {
  const version = readU8(payload, 0);
  if (version !== 0 && version !== 1) {
    return undefined;
  }
  return payload.length === options.lengths[version] ? version : undefined;
}

/** Reads a tkhd box. */
export function parseTrackHeader(payload: Uint8Array): TrackHeader | undefined {
  const version = exactVersion(payload, { lengths: TKHD_LENGTHS });
  if (version === undefined) {
    return undefined;
  }
  const matrixOffset = version === 0 ? 40 : 52;
  const sizeOffset = matrixOffset + MATRIX_BYTES;
  return {
    rotation: readRotation(payload, { offset: matrixOffset }),
    width: readU32(payload, sizeOffset) / UNIT,
    height: readU32(payload, sizeOffset + 4) / UNIT,
  };
}

/** Reads an mvhd box. */
export function parseMovieHeader(payload: Uint8Array): TimedHeader | undefined {
  const version = exactVersion(payload, { lengths: MVHD_LENGTHS });
  if (version === undefined) {
    return undefined;
  }
  const timescale = readU32(payload, version === 0 ? 12 : 20);
  if (timescale === 0) {
    return undefined;
  }
  const duration = version === 0 ? readU32(payload, 16) : readU64(payload, 24);
  if (duration === undefined) {
    return undefined;
  }
  return {
    timescale,
    rotation: readRotation(payload, { offset: version === 0 ? 36 : 48 }),
    durationMs: (duration / timescale) * MILLISECONDS,
  };
}

/** Reads the timescale of an mdhd box. */
export function parseMediaTimescale(payload: Uint8Array): number | undefined {
  const version = exactVersion(payload, { lengths: MDHD_LENGTHS });
  if (version === undefined) {
    return undefined;
  }
  const timescale = readU32(payload, version === 0 ? 12 : 20);
  return timescale === 0 ? undefined : timescale;
}

/** Reads one signed media time. -1 marks an empty edit. Other negatives and values past 2^53 are undefined. */
function readMediaTime(payload: Uint8Array, options: MediaTimeOptions): number | undefined {
  const { offset, version } = options;
  if (version === 0) {
    const raw = readU32(payload, offset);
    if (raw === ALL_ONES) {
      return EMPTY_TIME;
    }
    return raw < SIGN_BIT ? raw : undefined;
  }
  const high = readU32(payload, offset);
  const low = readU32(payload, offset + 4);
  if (high === ALL_ONES && low === ALL_ONES) {
    return EMPTY_TIME;
  }
  return high < SIGN_BIT ? readU64(payload, offset) : undefined;
}

/**
 * Reads an elst box. Undefined payload hides nothing. "complex" means more than one real edit,
 * or a real edit that is not rate 1 or follows something other than leading empty edits.
 */
export function parseEdit(
  payload: Uint8Array | undefined,
  options: EditOptions,
): TrackEdit | "complex" | undefined {
  if (payload === undefined) {
    return { startMs: 0, endMs: 0, emptyMs: 0 };
  }
  if (options.timescale === 0 || options.movieTimescale === 0) {
    return undefined;
  }
  const version = readU8(payload, 0);
  if (version !== 0 && version !== 1) {
    return undefined;
  }
  const entrySize = version === 0 ? 12 : 20;
  const sizeBytes = version === 0 ? 4 : 8;
  const count = readU32(payload, 4);
  if (payload.length !== EDIT_HEADER_BYTES + count * entrySize) {
    return undefined;
  }
  if (count === 0) {
    return { startMs: 0, endMs: 0, emptyMs: 0 };
  }
  let emptySeconds = 0;
  let real: { mediaTime: number; segment: number } | undefined;
  for (let index = 0; index < count; index += 1) {
    const offset = EDIT_HEADER_BYTES + index * entrySize;
    const segment = version === 0 ? readU32(payload, offset) : readU64(payload, offset);
    if (segment === undefined) {
      return undefined;
    }
    const mediaTime = readMediaTime(payload, { offset: offset + sizeBytes, version });
    if (real === undefined && mediaTime === EMPTY_TIME) {
      emptySeconds += segment / options.movieTimescale;
      continue;
    }
    const rateWhole = readU16(payload, offset + 2 * sizeBytes);
    const rateFraction = readU16(payload, offset + 2 * sizeBytes + 2);
    const isUnitRate = rateWhole === 1 && rateFraction === 0;
    if (real !== undefined || mediaTime === undefined) {
      return "complex";
    }
    if (mediaTime < 0 || !isUnitRate) {
      return "complex";
    }
    real = { mediaTime, segment };
  }
  if (real === undefined) {
    return "complex";
  }
  const { mediaTime, segment } = real;
  const startMs = Math.max(
    0,
    Math.round(((mediaTime - options.firstOffset) / options.timescale) * MILLISECONDS),
  );
  const endSeconds =
    (options.duration + options.firstOffset - mediaTime) / options.timescale -
    segment / options.movieTimescale;
  const endMs = Math.max(0, Math.round(endSeconds * MILLISECONDS));
  return { startMs, endMs, emptyMs: Math.round(emptySeconds * MILLISECONDS) };
}
