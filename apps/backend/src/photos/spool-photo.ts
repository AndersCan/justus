import type { RangeRead, RangeStream, ReadRangeOptions } from "../ports/drive-store";

/** No file is this long, so reading here answers with the size and fetches no bytes. */
const PAST_ANY_END = Number.MAX_SAFE_INTEGER;

const UNWANTED = "nobody waits for the photo any more";

export interface PhotoSource {
  readRange(range: ReadRangeOptions): Promise<RangeRead>;
}

export interface OpenPhotoOptions {
  /** A larger photo is refused before any of it is fetched. */
  maxBytes: number;
  /** One wait for the photo's first bytes; after it they are asked for again while `isWanted`. */
  waitMs: number;
  /** False once nobody waits for the photo: the page went away, it left the album, or the app closes. */
  isWanted(): boolean;
}

/**
 * Opens a photo of another phone's drive, waiting for that phone as long as somebody wants the photo.
 * "empty": the file has no bytes. The caller ends the stream, which also ends the fetch.
 */
export async function openPhoto(
  source: PhotoSource,
  options: OpenPhotoOptions,
): Promise<RangeStream | "empty"> {
  const { maxBytes, waitMs, isWanted } = options;
  function refuseLarger(size: number): void {
    if (size > maxBytes) throw new Error(`photo too large (${size} bytes)`);
  }
  while (isWanted()) {
    const wait = { timeoutMs: waitMs, patient: true } as const;
    const found = await source.readRange({ start: PAST_ANY_END, end: PAST_ANY_END, ...wait });
    if (found.kind === "timedOut") continue;
    if (found.kind === "missing") throw new Error("the photo is not on its phone");
    refuseLarger(found.size);
    if (found.size === 0) return "empty";
    if (!isWanted()) break;
    const read = await source.readRange({ start: 0, end: found.size - 1, ...wait });
    if (read.kind === "timedOut") continue;
    if (read.kind !== "open") throw new Error("the photo is not on its phone any more");
    if (read.size === found.size) return read.stream;
    // Another file took its place meanwhile: look again.
    read.stream.destroy();
  }
  throw new Error(UNWANTED);
}

export interface UnwantedOptions {
  /** How often to look. */
  everyMs: number;
  isWanted(): boolean;
}

/**
 * Ends a stream that brought nothing since the last look once nobody wants the photo; one that still
 * brings bytes goes on. Call it with the reader already listening. Returns a function that stops looking.
 */
export function endWhenUnwanted(stream: RangeStream, options: UnwantedOptions): () => void {
  let hasNew = false;
  stream.on("data", () => {
    hasNew = true;
  });
  const timer = setInterval(() => {
    if (!hasNew && !options.isWanted()) stream.destroy(new Error(UNWANTED));
    hasNew = false;
  }, options.everyMs);
  return () => clearInterval(timer);
}
