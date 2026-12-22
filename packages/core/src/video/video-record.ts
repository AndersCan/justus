import { isVideoProfileName, type VideoProfileName } from "./profiles";

/** The codec this build can play. */
export const VIDEO_CODEC = "h264";

/** A video as a peer describes it. These are its claims, not checked facts. Sizes are as displayed. */
export interface VideoRecord {
  codec: string;
  durationMs: number;
  width: number;
  height: number;
  quality: VideoProfileName;
}

const CODEC_PATTERN = /^[a-z0-9._-]{1,16}$/;
const MAX_SIDE = 16_384;
const MAX_DURATION_MS = 86_400_000;

/**
 * Reads a peer's video record and keeps only its known keys. Returns
 * undefined for anything that is not a well-formed record, so a caller must
 * tell "no video key" from "bad video key" itself. A well-formed codec this
 * build does not know is kept, so a copied record is not damaged. A quality
 * this build does not know reads as "default": it says how the file was made, not
 * whether it plays.
 */
export function parseVideoRecord(value: unknown): VideoRecord | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const fields = new Map(Object.entries(value));
  const codec = readCodec(fields.get("codec"));
  const durationMs = readInteger(fields.get("durationMs"), { maximum: MAX_DURATION_MS });
  const width = readInteger(fields.get("width"), { maximum: MAX_SIDE });
  const height = readInteger(fields.get("height"), { maximum: MAX_SIDE });
  if (codec === undefined || durationMs === undefined) {
    return undefined;
  }
  if (width === undefined || height === undefined) {
    return undefined;
  }
  const quality = readQuality(fields.get("quality"));
  return { codec, durationMs, width, height, quality };
}

/** Whether this build can play the record's codec. */
export function canPlayRecord(record: VideoRecord): boolean {
  return record.codec === VIDEO_CODEC;
}

function readQuality(value: unknown): VideoProfileName {
  return isVideoProfileName(value) ? value : "default";
}

function readCodec(value: unknown): string | undefined {
  if (typeof value === "string" && CODEC_PATTERN.test(value)) {
    return value;
  }
  return undefined;
}

/** Bounds for a whole number read from a peer. */
interface IntegerOptions {
  maximum: number;
}

function readInteger(value: unknown, options: IntegerOptions): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return undefined;
  }
  if (value < 1 || value > options.maximum) {
    return undefined;
  }
  return value;
}
