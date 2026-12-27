import { type ReadBytes, readExactly } from "../../video/mp4/read-exactly";

/**
 * Why a photo is refused. "unreadable" is not a bad photo: the read failed and may work later, so
 * never remember it as a verdict on the file. All others stay true for the same bytes.
 */
export type InspectRefusal =
  | "unreadable"
  | "broken"
  | "file-too-large"
  | "header-too-large"
  | "too-many-pixels"
  | "side-too-long"
  | "progressive-too-large"
  | "too-many-scans"
  | "animated"
  | "inner-too-large"
  | "size-mismatch";

/** Where in the file to start. */
export interface OffsetOptions {
  offset: number;
}

export interface OnwardOptions {
  /** "scans" is for going through the picture data of a progressive JPEG to count its scans. */
  budget: "header" | "scans";
}

/**
 * Reads parts of one file within a budget, holding one piece of it at a time. The first failure sticks: from then on every read gives
 * no bytes, takePart is false, and the parsers run out by themselves.
 */
export interface HeaderReader {
  size: number;
  /** Exactly length bytes, or none after a failure. */
  read(offset: number, length: number): Promise<Uint8Array>;
  /** Two bytes or more from here on: what is at hand, else a large piece. None after a failure. */
  readOnward(offset: number, options: OnwardOptions): Promise<Uint8Array>;
  /** Counts one part (segment, chunk, box). False when there are too many, or after a failure. */
  takePart(): boolean;
  fail(why: InspectRefusal): undefined;
  failure(): InspectRefusal | undefined;
}

export interface HeaderReaderOptions {
  size: number;
  maxBytes: number;
  /** Bytes that may be read on top of maxBytes, only to count scans. */
  maxScanBytes: number;
  maxParts: number;
  /** Small reads fetch this much, so that neighbouring ones need no second trip. */
  windowBytes: number;
}

interface Piece {
  offset: number;
  bytes: Uint8Array;
}

interface PieceOptions {
  length: number;
}

interface FetchOptions extends PieceOptions, OnwardOptions {}

const LARGE_PIECE_BYTES = 256 * 1024;

export function createHeaderReader(
  readRange: ReadBytes,
  options: HeaderReaderOptions,
): HeaderReader {
  const { size } = options;
  const nothing = new Uint8Array(0);
  const bytesLeft = { header: options.maxBytes, scans: options.maxScanBytes };
  let partsLeft = options.maxParts;
  let failure: InspectRefusal | undefined;
  let held: Piece = { offset: 0, bytes: nothing };

  function fail(why: InspectRefusal): undefined {
    failure ??= why;
  }

  function fromHeld(offset: number, piece: PieceOptions): Uint8Array | undefined {
    const start = offset - held.offset;
    const end = start + piece.length;
    const isHeld = start >= 0 && end <= held.bytes.length;
    return isHeld ? held.bytes.subarray(start, end) : undefined;
  }

  async function read(offset: number, length: number): Promise<Uint8Array> {
    if (failure !== undefined) return nothing;
    const known = fromHeld(offset, { length });
    if (known !== undefined) return known;
    if (!canFetch(offset, { length, budget: "header" })) return nothing;
    const wanted = Math.max(length, options.windowBytes);
    const bytes = await fetchFrom(offset, { length: wanted, budget: "header" });
    return bytes.subarray(0, length);
  }

  function readOnward(offset: number, { budget }: OnwardOptions): Promise<Uint8Array> {
    if (failure !== undefined) return Promise.resolve(nothing);
    const known = fromHeld(offset, { length: 2 });
    if (known !== undefined) return Promise.resolve(held.bytes.subarray(offset - held.offset));
    if (!canFetch(offset, { length: 2, budget })) return Promise.resolve(nothing);
    return fetchFrom(offset, { length: LARGE_PIECE_BYTES, budget });
  }

  function canFetch(offset: number, piece: FetchOptions): boolean {
    if (offset < 0 || offset + piece.length > size) fail("broken");
    if (piece.length > bytesLeft[piece.budget]) {
      // Only pictures that are listed twice or overlap use up the budget for scans.
      fail(piece.budget === "scans" ? "too-many-scans" : "header-too-large");
    }
    return failure === undefined;
  }

  async function fetchFrom(offset: number, piece: FetchOptions): Promise<Uint8Array> {
    const wanted = Math.min(piece.length, size - offset, bytesLeft[piece.budget]);
    bytesLeft[piece.budget] -= wanted;
    // Let go of the last piece first, so that two are never in memory.
    held = { offset: 0, bytes: nothing };
    const bytes = await readExactly({ size, read: readRange }, { offset, length: wanted });
    if (typeof bytes === "string") {
      fail("unreadable");
      return nothing;
    }
    held = { offset, bytes };
    return bytes;
  }

  function takePart(): boolean {
    if (failure !== undefined) return false;
    if (partsLeft === 0) {
      fail("header-too-large");
      return false;
    }
    partsLeft -= 1;
    return true;
  }

  return { size, read, readOnward, takePart, fail, failure: () => failure };
}
