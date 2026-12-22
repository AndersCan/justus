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
    squareEntry: paspBox !== undefined && readSquare(paspBox.payload),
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

function readAvcSps(payload: Uint8Array): SpsFacts | undefined {
  if (payload.length < AVC_SPS_OFFSET) {
    return undefined;
  }
  const isVersionOne = readU8(payload, 0) === AVC_CONFIG_VERSION;
  const spsCount = readU8(payload, AVC_SPS_COUNT_OFFSET) & AVC_SPS_COUNT_MASK;
  if (!isVersionOne || spsCount !== SINGLE_SPS_COUNT) {
    return undefined;
  }
  const spsLength = readU16(payload, AVC_SPS_LENGTH_OFFSET);
  const spsEnd = AVC_SPS_OFFSET + spsLength;
  if (spsLength === 0 || spsEnd > payload.length) {
    return undefined;
  }
  return parseSps(payload.subarray(AVC_SPS_OFFSET, spsEnd));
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
