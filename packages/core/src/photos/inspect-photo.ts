import type { ReadBytes } from "../video/mp4/read-exactly";
import { readFourcc, readU16, readU32, readU8 } from "../video/mp4/byte-fields";
import {
  createHeaderReader,
  type HeaderReader,
  type InspectRefusal,
} from "./inspect/header-reader";
import { inspectHeic } from "./inspect/inspect-heic";
import { inspectJpeg } from "./inspect/inspect-jpeg";
import { inspectPng } from "./inspect/inspect-png";
import { inspectWebp } from "./inspect/inspect-webp";
import type { PhotoHeader } from "./inspect/photo-header";
import {
  MAX_ORIGINAL_BYTES,
  MAX_ORIGINAL_PIXELS,
  MAX_ORIGINAL_SIDE,
  type OriginalFacts,
} from "./original-facts";

export type InspectedPhoto =
  | {
      ok: true;
      facts: OriginalFacts;
      /** The file seems to hold a short film, often with sound. */
      maybeMotion: boolean;
      /**
       * Pixels of the largest picture a decoder works through, all tiles and what a crop hides included: more than
       * the width and height in `facts` say. Counted twice when they take twice the memory. 0 for "other", which no
       * decoder gets.
       */
      codedPixels: number;
    }
  | { ok: false; why: InspectRefusal };

export interface InspectPhotoOptions {
  size: number;
}

const MAX_HEADER_BYTES = 4 * 1024 * 1024;
const MAX_PARTS = 2000;
const WINDOW_BYTES = 1024;
const MAX_PROGRESSIVE_PIXELS = 50_000_000;
const KIND_BYTES = 512;
/**
 * A PNG or WebP is decoded at full size however small it is drawn: 256 MB at four bytes a pixel. Phones and long
 * screenshots stay under 50 million. A JPEG or HEIC of a phone can have 200 million, and is left alone.
 */
const MAX_WHOLE_PIXELS = 64_000_000;

/**
 * What a photo file is, from its first bytes and headers, before any decoder sees it. Never
 * rejects. Reads 4 MB at most, except in two kinds of JPEG, where it goes on through the file a piece
 * at a time: a progressive one, to count the scans, up to the first one over the limit, and one with
 * Google's list of HDR layers, to find where the main picture ends.
 *
 * With `why: "unreadable"` the read failed and says nothing about the photo: try again later.
 */
export async function inspectPhoto(
  readRange: ReadBytes,
  options: InspectPhotoOptions,
): Promise<InspectedPhoto> {
  const { size } = options;
  if (!Number.isSafeInteger(size) || size < 1) return { ok: false, why: "broken" };
  if (size > MAX_ORIGINAL_BYTES) return { ok: false, why: "file-too-large" };
  const reader = createHeaderReader(readRange, {
    size,
    maxBytes: MAX_HEADER_BYTES,
    // The main picture, and the pictures it lists.
    maxScanBytes: size * 2,
    maxParts: MAX_PARTS,
    windowBytes: WINDOW_BYTES,
  });
  const header = await readHeader(reader);
  const why = reader.failure();
  if (why !== undefined) return { ok: false, why };
  if (header === undefined) return { ok: false, why: "broken" };
  if (header === "other") {
    const facts: OriginalFacts = { v: 1, format: "other", bytes: size, hdr: "unknown" };
    return { ok: true, facts, maybeMotion: false, codedPixels: 0 };
  }
  const excess = findExcess(header);
  if (excess !== undefined) return { ok: false, why: excess };
  const { format, width, height, hdr, hdrLayers, maybeMotion, codedPixels } = header;
  const facts: OriginalFacts = { v: 1, format, bytes: size, width, height, hdr };
  if (hdr === "yes") facts.hdrLayers = hdrLayers;
  // Only here: the limit above is on what may be kept, not on what a phone can decode.
  return {
    ok: true,
    facts,
    maybeMotion,
    codedPixels: header.isDeep ? 2 * codedPixels : codedPixels,
  };
}

/** Whether a file somebody else added may be given to a decoder. */
export function mayOpenFromOthers(photo: InspectedPhoto): boolean {
  if (!photo.ok || !isDrawable(photo.facts)) return false;
  return !isDecodedWhole(photo.facts) || photo.codedPixels <= MAX_WHOLE_PIXELS;
}

/**
 * Whether a decoder may get an original of this kind and size. Any other is kept and passed on, never opened. The
 * facts do not say how deep the colours are: only `mayOpenFromOthers` knows that.
 */
export function isDrawable(facts: OriginalFacts): boolean {
  const { format, width = 0, height = 0 } = facts;
  if (format === "other") return false;
  return !isDecodedWhole(facts) || width * height <= MAX_WHOLE_PIXELS;
}

function isDecodedWhole({ format }: OriginalFacts): boolean {
  return format === "png" || format === "webp";
}

function findExcess(header: PhotoHeader): InspectRefusal | undefined {
  const { width, height } = header;
  const pixels = width * height;
  if (pixels === 0) return "broken";
  if (Math.max(width, height) > MAX_ORIGINAL_SIDE) return "side-too-long";
  if (Math.max(pixels, header.codedPixels) > MAX_ORIGINAL_PIXELS) return "too-many-pixels";
  if (header.innerPixels > (header.uncroppedPixels ?? pixels)) return "inner-too-large";
  if (header.progressivePixels > MAX_PROGRESSIVE_PIXELS) return "progressive-too-large";
  return undefined;
}

async function readHeader(reader: HeaderReader): Promise<PhotoHeader | "other" | undefined> {
  const head = await reader.read(0, Math.min(reader.size, KIND_BYTES));
  switch (kindOf(head)) {
    case "jpeg":
      return inspectJpeg(reader);
    case "png":
      return inspectPng(reader);
    case "webp":
      return inspectWebp(reader);
    case "heic":
      return inspectHeic(reader);
    case "sequence":
      return reader.fail("animated");
    case "other":
      return "other";
  }
}

function kindOf(head: Uint8Array): "jpeg" | "png" | "webp" | "heic" | "sequence" | "other" {
  if (readU16(head, 0) === 0xffd8 && readU8(head, 2) === 0xff) return "jpeg";
  if (readU32(head, 0) === 0x89504e47 && readU32(head, 4) === 0x0d0a1a0a) return "png";
  if (readFourcc(head, 0) === "RIFF" && readFourcc(head, 8) === "WEBP") return "webp";
  return readFourcc(head, 4) === "ftyp" ? kindOfBrands(head) : "other";
}

function kindOfBrands(head: Uint8Array): "heic" | "sequence" | "other" {
  const main = readFourcc(head, 8);
  const brands = [main];
  const end = Math.min(readU32(head, 0), head.length);
  for (let at = 16; at + 4 <= end; at += 4) brands.push(readFourcc(head, at));
  if (brands.includes("avif") || brands.includes("avis")) return "other";
  if (["hevc", "hevx", "hevm", "hevs", "msf1"].includes(main)) return "sequence";
  const isStill = brands.some((brand) => ["heic", "heix", "heim", "heis", "mif1"].includes(brand));
  return isStill ? "heic" : "other";
}
