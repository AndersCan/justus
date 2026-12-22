import { type BitReader, createBitReader } from "./bit-reader";
import { readU8 } from "../mp4/byte-fields";

/** Facts from a sequence parameter set. width and height are after cropping. */
export interface SpsFacts {
  profile: number;
  /** constraint_set1_flag: a Baseline stream that is also valid Main, so without its rarely decoded tools. */
  mainCompatible: boolean;
  level: number;
  bitDepth: number;
  chromaFormat: number;
  interlaced: boolean;
  width: number;
  height: number;
  squarePixels: boolean;
  fullRange: boolean;
  primaries: number | undefined;
  transfer: number | undefined;
  matrix: number | undefined;
}

interface ChromaFacts {
  chromaFormat: number;
  chromaArrayType: number;
  bitDepth: number;
}

interface PictureGeometry {
  width: number;
  height: number;
  frameMbsOnly: boolean;
}

interface PictureSize {
  width: number;
  height: number;
}

interface CropOffsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface VideoSignal {
  fullRange: boolean;
  primaries: number | undefined;
  transfer: number | undefined;
  matrix: number | undefined;
}

interface ColourAndAspect extends VideoSignal {
  squarePixels: boolean;
}

const NAL_TYPE_SPS = 7;
const NAL_TYPE_MASK = 0x1f;
const EMULATION_PREVENTION_BYTE = 3;
const MACROBLOCK_SIDE = 16;
const MAX_MACROBLOCKS_PER_SIDE = 1024;
const MAIN_COMPATIBLE_FLAG = 0x40;
const MAX_PICTURE_SIDE = 16384;
const MAX_LOG2_MINUS4 = 12;
const MAX_POC_CYCLE_LENGTH = 255;
const MAX_CHROMA_FORMAT = 3;
const MAX_BIT_DEPTH_MINUS8 = 6;
const DEFAULT_CHROMA_FORMAT = 1;
const DEFAULT_BIT_DEPTH = 8;
const EXTENDED_SAR = 255;
const SCALE_MODULUS = 256;
const DEFAULT_LAST_SCALE = 8;
const SMALL_SCALING_LIST_SIZE = 16;
const LARGE_SCALING_LIST_SIZE = 64;
const SMALL_SCALING_LIST_COUNT = 6;
const SCALING_LIST_COUNT_WITH_444 = 12;
const SCALING_LIST_COUNT_OTHER = 8;
const HIGH_PROFILES: readonly number[] = [
  100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135,
];
const NO_CROP: CropOffsets = { left: 0, right: 0, top: 0, bottom: 0 };
const NO_VIDEO_SIGNAL: VideoSignal = {
  fullRange: false,
  primaries: undefined,
  transfer: undefined,
  matrix: undefined,
};
const NO_COLOUR_AND_ASPECT: ColourAndAspect = { squarePixels: true, ...NO_VIDEO_SIGNAL };

/** Parses a sequence parameter set NAL unit (header byte included). undefined when it is not an SPS, is cut short, or describes an impossible picture. */
export function parseSps(nal: Uint8Array): SpsFacts | undefined {
  const isSps = (readU8(nal, 0) & NAL_TYPE_MASK) === NAL_TYPE_SPS;
  if (!isSps) {
    return undefined;
  }
  const reader = createBitReader(removeEmulationPrevention(nal));
  const profile = reader.readBits(8);
  const constraints = reader.readBits(8);
  const level = reader.readBits(8);
  reader.readUnsigned();
  const chroma = readChromaFacts(reader, { profile });
  if (chroma === undefined) {
    return undefined;
  }
  if (!readFrameAndOrderFields(reader)) {
    return undefined;
  }
  reader.readUnsigned();
  reader.readBits(1);
  const geometry = readPictureGeometry(reader);
  if (geometry === undefined) {
    return undefined;
  }
  const crop = readCropOffsets(reader);
  const colourAndAspect =
    reader.readBits(1) === 1 ? readColourAndAspect(reader) : NO_COLOUR_AND_ASPECT;
  if (reader.overran()) {
    return undefined;
  }
  const picture = cropPicture(geometry, { crop, chroma });
  if (picture === undefined) {
    return undefined;
  }
  const isTooLarge = picture.width > MAX_PICTURE_SIDE || picture.height > MAX_PICTURE_SIDE;
  if (isTooLarge) {
    return undefined;
  }
  return {
    profile,
    mainCompatible: (constraints & MAIN_COMPATIBLE_FLAG) !== 0,
    level,
    bitDepth: chroma.bitDepth,
    chromaFormat: chroma.chromaFormat,
    interlaced: !geometry.frameMbsOnly,
    width: picture.width,
    height: picture.height,
    squarePixels: colourAndAspect.squarePixels,
    fullRange: colourAndAspect.fullRange,
    primaries: colourAndAspect.primaries,
    transfer: colourAndAspect.transfer,
    matrix: colourAndAspect.matrix,
  };
}

/** Drops the NAL header byte and the 0x03 that escapes 00 00 0x sequences inside the payload. */
function removeEmulationPrevention(nal: Uint8Array): Uint8Array {
  const output = new Uint8Array(nal.length);
  let written = 0;
  let zeroRun = 0;
  for (let index = 1; index < nal.length; index += 1) {
    const byte = readU8(nal, index);
    const isEscape = zeroRun >= 2 && byte === EMULATION_PREVENTION_BYTE;
    if (isEscape) {
      zeroRun = 0;
    } else {
      output[written] = byte;
      written += 1;
      zeroRun = byte === 0 ? zeroRun + 1 : 0;
    }
  }
  return output.subarray(0, written);
}

interface ReadChromaFactsOptions {
  profile: number;
}

interface SkipScalingListsOptions {
  listCount: number;
}

interface SkipScalingListOptions {
  size: number;
}

interface CropPictureOptions {
  crop: CropOffsets;
  chroma: ChromaFacts;
}

function readChromaFacts(
  reader: BitReader,
  options: ReadChromaFactsOptions,
): ChromaFacts | undefined {
  const isHighProfile = HIGH_PROFILES.includes(options.profile);
  if (!isHighProfile) {
    return {
      chromaFormat: DEFAULT_CHROMA_FORMAT,
      chromaArrayType: DEFAULT_CHROMA_FORMAT,
      bitDepth: DEFAULT_BIT_DEPTH,
    };
  }
  const chromaFormat = reader.readUnsigned();
  if (chromaFormat > MAX_CHROMA_FORMAT) {
    return undefined;
  }
  const hasSeparatePlanes = chromaFormat === MAX_CHROMA_FORMAT && reader.readBits(1) === 1;
  const lumaMinus8 = reader.readUnsigned();
  const chromaMinus8 = reader.readUnsigned();
  if (lumaMinus8 > MAX_BIT_DEPTH_MINUS8 || chromaMinus8 > MAX_BIT_DEPTH_MINUS8) {
    return undefined;
  }
  reader.readBits(1);
  const hasScalingLists = reader.readBits(1) === 1;
  if (hasScalingLists) {
    const listCount =
      chromaFormat === MAX_CHROMA_FORMAT ? SCALING_LIST_COUNT_WITH_444 : SCALING_LIST_COUNT_OTHER;
    skipScalingLists(reader, { listCount });
  }
  return {
    chromaFormat,
    chromaArrayType: hasSeparatePlanes ? 0 : chromaFormat,
    bitDepth: Math.max(lumaMinus8, chromaMinus8) + DEFAULT_BIT_DEPTH,
  };
}

function skipScalingLists(reader: BitReader, options: SkipScalingListsOptions): void {
  for (let index = 0; index < options.listCount; index += 1) {
    const isPresent = reader.readBits(1) === 1;
    if (isPresent) {
      const isSmall = index < SMALL_SCALING_LIST_COUNT;
      skipScalingList(reader, {
        size: isSmall ? SMALL_SCALING_LIST_SIZE : LARGE_SCALING_LIST_SIZE,
      });
    }
  }
}

/** Walks scaling_list() only to find its end. The values do not change any fact read here. */
function skipScalingList(reader: BitReader, options: SkipScalingListOptions): void {
  let lastScale = DEFAULT_LAST_SCALE;
  let nextScale = DEFAULT_LAST_SCALE;
  for (let index = 0; index < options.size; index += 1) {
    if (nextScale !== 0) {
      const delta = reader.readSigned();
      nextScale = wrapScale(lastScale + delta);
    }
    if (nextScale !== 0) {
      lastScale = nextScale;
    }
  }
}

function wrapScale(value: number): number {
  return ((value % SCALE_MODULUS) + SCALE_MODULUS) % SCALE_MODULUS;
}

/** Reads log2_max_frame_num and the picture order count fields. false when a value is out of range. */
function readFrameAndOrderFields(reader: BitReader): boolean {
  const frameNumMinus4 = reader.readUnsigned();
  if (frameNumMinus4 > MAX_LOG2_MINUS4) {
    return false;
  }
  const orderType = reader.readUnsigned();
  if (orderType === 0) {
    return reader.readUnsigned() <= MAX_LOG2_MINUS4;
  }
  if (orderType === 1) {
    return readPictureOrderCycle(reader);
  }
  return orderType === 2;
}

function readPictureOrderCycle(reader: BitReader): boolean {
  reader.readBits(1);
  reader.readSigned();
  reader.readSigned();
  const cycleLength = reader.readUnsigned();
  if (cycleLength > MAX_POC_CYCLE_LENGTH) {
    return false;
  }
  for (let index = 0; index < cycleLength; index += 1) {
    reader.readSigned();
  }
  return true;
}

/** Reads the coded size in macroblocks and the frame flags. Width and height here are before cropping. */
function readPictureGeometry(reader: BitReader): PictureGeometry | undefined {
  const widthMbsMinus1 = reader.readUnsigned();
  const heightMapMinus1 = reader.readUnsigned();
  const frameMbsOnly = reader.readBits(1) === 1;
  if (!frameMbsOnly) {
    reader.readBits(1);
  }
  reader.readBits(1);
  const isWidthTooLarge = widthMbsMinus1 >= MAX_MACROBLOCKS_PER_SIDE;
  const isHeightTooLarge = heightMapMinus1 >= MAX_MACROBLOCKS_PER_SIDE;
  if (isWidthTooLarge || isHeightTooLarge) {
    return undefined;
  }
  const fieldCount = frameMbsOnly ? 1 : 2;
  return {
    width: (widthMbsMinus1 + 1) * MACROBLOCK_SIDE,
    height: fieldCount * (heightMapMinus1 + 1) * MACROBLOCK_SIDE,
    frameMbsOnly,
  };
}

function readCropOffsets(reader: BitReader): CropOffsets {
  const hasCrop = reader.readBits(1) === 1;
  if (!hasCrop) {
    return NO_CROP;
  }
  const left = reader.readUnsigned();
  const right = reader.readUnsigned();
  const top = reader.readUnsigned();
  const bottom = reader.readUnsigned();
  return { left, right, top, bottom };
}

/** Applies the crop units of 7.4.2.1.1. undefined when the crop leaves no picture. */
function cropPicture(
  geometry: PictureGeometry,
  options: CropPictureOptions,
): PictureSize | undefined {
  const { crop, chroma } = options;
  const isHalfWidth = chroma.chromaArrayType === 1 || chroma.chromaArrayType === 2;
  const unitX = isHalfWidth ? 2 : 1;
  const heightFactor = chroma.chromaArrayType === 1 ? 2 : 1;
  const unitY = (geometry.frameMbsOnly ? 1 : 2) * heightFactor;
  const cropX = (crop.left + crop.right) * unitX;
  const cropY = (crop.top + crop.bottom) * unitY;
  const isWidthGone = cropX >= geometry.width;
  const isHeightGone = cropY >= geometry.height;
  if (isWidthGone || isHeightGone) {
    return undefined;
  }
  return { width: geometry.width - cropX, height: geometry.height - cropY };
}

/** Reads the VUI up to and including the colour description. */
function readColourAndAspect(reader: BitReader): ColourAndAspect {
  const squarePixels = readIsSquare(reader);
  skipOverscan(reader);
  const signal = readVideoSignal(reader);
  return { squarePixels, ...signal };
}

function readIsSquare(reader: BitReader): boolean {
  const hasAspectRatio = reader.readBits(1) === 1;
  if (!hasAspectRatio) {
    return true;
  }
  const aspectRatioCode = reader.readBits(8);
  if (aspectRatioCode === EXTENDED_SAR) {
    const sarWidth = reader.readBits(16);
    const sarHeight = reader.readBits(16);
    const hasZeroPart = sarWidth === 0 || sarHeight === 0;
    return sarWidth === sarHeight || hasZeroPart;
  }
  return aspectRatioCode === 0 || aspectRatioCode === 1;
}

function skipOverscan(reader: BitReader): void {
  const hasOverscan = reader.readBits(1) === 1;
  if (hasOverscan) {
    reader.readBits(1);
  }
}

function readVideoSignal(reader: BitReader): VideoSignal {
  const hasVideoSignal = reader.readBits(1) === 1;
  if (!hasVideoSignal) {
    return NO_VIDEO_SIGNAL;
  }
  reader.readBits(3);
  const fullRange = reader.readBits(1) === 1;
  const hasColourDescription = reader.readBits(1) === 1;
  if (!hasColourDescription) {
    return { ...NO_VIDEO_SIGNAL, fullRange };
  }
  const primaries = reader.readBits(8);
  const transfer = reader.readBits(8);
  const matrix = reader.readBits(8);
  return { fullRange, primaries, transfer, matrix };
}
