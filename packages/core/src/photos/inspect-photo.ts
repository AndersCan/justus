export type HdrLayer = "iso" | "google" | "apple";

/** The `original` record in a photo's metadata. */
export type OriginalFacts = {
  v: 1;
  format: "jpeg" | "heic" | "png" | "webp" | "other";
  bytes: number;
  width?: number;
  height?: number;
  hdr: "yes" | "no" | "unknown";
  hdrLayers?: HdrLayer[];
};

export type InspectedPhoto =
  | { kind: "photo"; facts: OriginalFacts }
  | { kind: "refused"; why: string };

export interface InspectOptions {
  /** Bytes of the whole file. */
  size: number;
}

/** Reads a photo's headers only, never its pixels, and refuses a file that is not safe to open. */
export function inspectPhoto(
  _readRange: (offset: number, length: number) => Promise<Uint8Array>,
  _options: InspectOptions,
): Promise<InspectedPhoto> {
  return Promise.reject(new Error("not built yet"));
}

const FORMATS: readonly unknown[] = ["jpeg", "heic", "png", "webp", "other"];
const HDR_ANSWERS: readonly unknown[] = ["yes", "no", "unknown"];

/** The `original` record as another phone wrote it, or undefined when it is not valid. */
export function parseOriginalFacts(value: unknown): OriginalFacts | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const facts = value as OriginalFacts;
  const isKnown =
    facts.v === 1 && FORMATS.includes(facts.format) && HDR_ANSWERS.includes(facts.hdr);
  return isKnown && Number.isSafeInteger(facts.bytes) && facts.bytes > 0 ? facts : undefined;
}
