import { readFourcc, readU16, readU32, readU8 } from "./byte-fields";
import type { Box } from "./child-boxes";
import { parseSps, type SpsFacts } from "../codec/parse-sps";
import { collectBoxes, countBoxes, findBox, type TrackContext } from "./track-context";

/** Colour description from a colr box. */
export interface Colour {
  primaries: number;
  transfer: number;
  matrix: number;
}

/** Facts read from one video sample entry. */
export interface VideoEntry {
  entry: string;
  width: number;
  height: number;
  sps: SpsFacts | undefined;
  squareEntry: boolean;
  colour: Colour | undefined;
  hdrBox: boolean;
  interlacedEntry: boolean;
}

/** Boxes to look for in a list, by type. */
export interface AnyBoxOptions {
  boxTypes: readonly string[];
}

/** A colr box and the track context its foreign colour types go to. */
export interface ColourOptions {
  colourBox: Box;
  context: TrackContext;
}

const AVC_ENTRY = "avc1";
const VISUAL_ENTRY_BYTES = 78;
const WIDTH_OFFSET = 24;
const HEIGHT_OFFSET = 26;
const VIDEO_KNOWN_CHILDREN = [
  "avcC",
  "colr",
  "pasp",
  "btrt",
  "fiel",
  "mdcv",
  "clli",
  "dvcC",
  "dvvC",
  "dvwC",
  "amve",
];
const HDR_BOX_TYPES = ["mdcv", "clli", "dvcC", "dvvC", "dvwC", "amve"];
const NO_REPEAT_TYPES = ["avcC", "colr", "pasp"];
const AVC_CONFIG_VERSION = 1;
const AVC_LENGTH_SIZE_OFFSET = 4;
const AVC_LENGTH_SIZE_MASK = 3;
/** A three-byte NAL length, which the format forbids. */
const AVC_BAD_LENGTH_SIZE = 2;
const AVC_EXTENSION_BYTES = 4;
const NAL_TYPE_MASK = 31;
const NAL_TYPE_PPS = 8;
const BASE_BIT_DEPTH = 8;
const AVC_SPS_COUNT_OFFSET = 5;
const AVC_SPS_COUNT_MASK = 31;
const AVC_SPS_LENGTH_OFFSET = 6;
const AVC_SPS_OFFSET = 8;
const SINGLE_SPS_COUNT = 1;
const PASP_BYTES = 8;
const COLR_TYPE_BYTES = 4;
const COLR_VALUES_END = 10;
const NCLX = "nclx";
const NCLC = "nclc";
const INTERLACED_FIELD_COUNT = 2;

interface PictureSetsOptions {
  offset: number;
}

/** Reads a video sample entry. Only avc1 children are read; other entries return neutral values. undefined when the entry is broken or repeats a box that must be unique. */
export function parseVideoEntry(box: Box, context: TrackContext): VideoEntry | undefined {
  if (box.type !== AVC_ENTRY) {
    return neutralVideoEntry(box.type);
  }
  if (box.payload.length < VISUAL_ENTRY_BYTES) {
    return undefined;
  }
  const children = collectBoxes(box.payload.subarray(VISUAL_ENTRY_BYTES), {
    context,
    known: VIDEO_KNOWN_CHILDREN,
  });
  if (children === undefined || hasRepeatedBox(children)) {
    return undefined;
  }
  const avcBox = findBox(children, { boxType: "avcC" });
  const paspBox = findBox(children, { boxType: "pasp" });
  const colourBox = findBox(children, { boxType: "colr" });
  const fielBox = findBox(children, { boxType: "fiel" });
  return {
    entry: box.type,
    width: readU16(box.payload, WIDTH_OFFSET),
    height: readU16(box.payload, HEIGHT_OFFSET),
    sps: avcBox === undefined ? undefined : readAvcSps(avcBox.payload),
    squareEntry: paspBox === undefined || readSquare(paspBox.payload),
    colour: colourBox === undefined ? undefined : readColour({ colourBox, context }),
    hdrBox: hasAnyBox(children, { boxTypes: HDR_BOX_TYPES }),
    interlacedEntry: fielBox !== undefined && readInterlaced(fielBox.payload),
  };
}

function neutralVideoEntry(entry: string): VideoEntry {
  return {
    entry,
    width: 0,
    height: 0,
    sps: undefined,
    squareEntry: false,
    colour: undefined,
    hdrBox: false,
    interlacedEntry: false,
  };
}

function hasRepeatedBox(children: Box[]): boolean {
  for (const boxType of NO_REPEAT_TYPES) {
    if (countBoxes(children, { boxType }) > 1) {
      return true;
    }
  }
  return false;
}

function hasAnyBox(children: Box[], options: AnyBoxOptions): boolean {
  for (const boxType of options.boxTypes) {
    if (countBoxes(children, { boxType }) > 0) {
      return true;
    }
  }
  return false;
}

/** The SPS of an avcC box. undefined when the box is broken, holds spare bytes, or contradicts its SPS. */
function readAvcSps(payload: Uint8Array): SpsFacts | undefined {
  if (payload.length < AVC_SPS_OFFSET) {
    return undefined;
  }
  const isVersionOne = readU8(payload, 0) === AVC_CONFIG_VERSION;
  const spsCount = readU8(payload, AVC_SPS_COUNT_OFFSET) & AVC_SPS_COUNT_MASK;
  const lengthSize = readU8(payload, AVC_LENGTH_SIZE_OFFSET) & AVC_LENGTH_SIZE_MASK;
  if (!isVersionOne || spsCount !== SINGLE_SPS_COUNT || lengthSize === AVC_BAD_LENGTH_SIZE) {
    return undefined;
  }
  const spsLength = readU16(payload, AVC_SPS_LENGTH_OFFSET);
  const spsEnd = AVC_SPS_OFFSET + spsLength;
  if (spsLength === 0 || spsEnd > payload.length) {
    return undefined;
  }
  const nal = payload.subarray(AVC_SPS_OFFSET, spsEnd);
  const sps = parseSps(nal);
  const extension = afterPictureSets(payload, { offset: spsEnd });
  if (sps === undefined || extension === undefined) {
    return undefined;
  }
  const hasSameProfile = payload[1] === nal[1] && payload[2] === nal[2] && payload[3] === nal[3];
  return hasSameProfile && extensionAgrees(extension, sps) ? sps : undefined;
}

/** What follows the picture parameter sets. undefined when there are none, or one is broken. */
function afterPictureSets(
  payload: Uint8Array,
  options: PictureSetsOptions,
): Uint8Array | undefined {
  const count = payload[options.offset] ?? 0;
  let offset = options.offset + 1;
  for (let index = 0; index < count; index += 1) {
    if (offset + 2 >= payload.length) {
      return undefined;
    }
    const start = offset + 2;
    offset = start + readU16(payload, offset);
    const isPictureSet = (readU8(payload, start) & NAL_TYPE_MASK) === NAL_TYPE_PPS;
    if (!isPictureSet || offset <= start || offset > payload.length) {
      return undefined;
    }
  }
  return count === 0 ? undefined : payload.subarray(offset);
}

/** The optional High profile bytes: chroma format, both bit depths, and no extra parameter sets. */
function extensionAgrees(extension: Uint8Array, sps: SpsFacts): boolean {
  if (extension.length === 0) {
    return true;
  }
  if (extension.length !== AVC_EXTENSION_BYTES) {
    return false;
  }
  const chromaFormat = readU8(extension, 0) & 3;
  const bitDepth = BASE_BIT_DEPTH + Math.max(readU8(extension, 1) & 7, readU8(extension, 2) & 7);
  const hasNoExtraSets = readU8(extension, 3) === 0;
  return hasNoExtraSets && chromaFormat === sps.chromaFormat && bitDepth === sps.bitDepth;
}

function readSquare(payload: Uint8Array): boolean {
  if (payload.length < PASP_BYTES) {
    return false;
  }
  return readU32(payload, 0) === readU32(payload, 4);
}

function readColour(options: ColourOptions): Colour | undefined {
  const payload = options.colourBox.payload;
  if (payload.length < COLR_TYPE_BYTES) {
    return undefined;
  }
  const colourType = readFourcc(payload, 0);
  const isKnownType = colourType === NCLX || colourType === NCLC;
  if (!isKnownType) {
    options.context.foreign.push("colr");
    return undefined;
  }
  if (payload.length < COLR_VALUES_END) {
    return undefined;
  }
  return {
    primaries: readU16(payload, 4),
    transfer: readU16(payload, 6),
    matrix: readU16(payload, 8),
  };
}

function readInterlaced(payload: Uint8Array): boolean {
  if (payload.length < 1) {
    return false;
  }
  return readU8(payload, 0) === INTERLACED_FIELD_COUNT;
}
