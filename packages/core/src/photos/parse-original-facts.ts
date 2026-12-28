import {
  type HdrLayer,
  MAX_ORIGINAL_BYTES,
  MAX_ORIGINAL_PIXELS,
  MAX_ORIGINAL_SIDE,
  type OriginalFacts,
} from "./original-facts";

/**
 * The `original` record another member wrote, or undefined when any part of it is missing, wrong or
 * over the limits. Fields this version does not know are left out.
 */
export function parseOriginalFacts(value: unknown): OriginalFacts | undefined {
  if (!isRecord(value) || value.v !== 1) return undefined;
  const { format, bytes, width, height, hdr, hdrLayers } = value;
  if (!isFormat(format) || !isHdr(hdr)) return undefined;
  if (!isCount(bytes, { max: MAX_ORIGINAL_BYTES })) return undefined;
  const facts: OriginalFacts = { v: 1, format, bytes, hdr };
  if (format === "other") {
    const hasSize = width !== undefined || height !== undefined;
    if (hasSize || hdr === "yes") return undefined;
  } else {
    const side = { max: MAX_ORIGINAL_SIDE };
    if (!isCount(width, side) || !isCount(height, side)) return undefined;
    if (width * height > MAX_ORIGINAL_PIXELS) return undefined;
    facts.width = width;
    facts.height = height;
  }
  if (hdr !== "yes") return hdrLayers === undefined ? facts : undefined;
  if (!isLayerList(hdrLayers)) return undefined;
  facts.hdrLayers = [...hdrLayers];
  return facts;
}

interface CountOptions {
  max: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown, options: CountOptions): value is number {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= options.max;
}

function isFormat(value: unknown): value is OriginalFacts["format"] {
  return ["jpeg", "heic", "png", "webp", "other"].some((format) => format === value);
}

function isHdr(value: unknown): value is OriginalFacts["hdr"] {
  return value === "yes" || value === "no" || value === "unknown";
}

function isLayerList(value: unknown): value is HdrLayer[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  const known = ["iso", "google", "apple"];
  const isKnown = value.every((layer) => known.includes(layer));
  return isKnown && new Set(value).size === value.length;
}
