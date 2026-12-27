import { type ReadBytes, readExactly } from "../../video/mp4/read-exactly";

/** Why a photo is refused. "unreadable" is about the read, not the photo: it may work later. */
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

/**
 * Reads parts of one file within a budget. The first failure sticks: from then on every read gives
 * no bytes, takePart is false, and the parsers run out by themselves.
 */
export interface HeaderReader {
  size: number;
  /** Exactly length bytes, or none after a failure. */
  read(offset: number, length: number): Promise<Uint8Array>;
  /** Two bytes or more from here on: what is at hand, else a large piece. None after a failure. */
  readOnward(offset: number): Promise<Uint8Array>;
  /** Counts one part (segment, chunk, box). False when there are too many, or after a failure. */
  takePart(): boolean;
  fail(why: InspectRefusal): undefined;
  failure(): InspectRefusal | undefined;
}

export interface HeaderReaderOptions {
  size: number;
  maxBytes: number;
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

const LARGE_PIECE_BYTES = 64 * 1024;

export function createHeaderReader(
  readRange: ReadBytes,
  options: HeaderReaderOptions,
): HeaderReader {
  const { size } = options;
  const nothing = new Uint8Array(0);
  let bytesLeft = options.maxBytes;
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
    if (!canFetch(offset, { length })) return nothing;
    const bytes = await fetchFrom(offset, { length: Math.max(length, options.windowBytes) });
    return bytes.subarray(0, length);
  }

  function readOnward(offset: number): Promise<Uint8Array> {
    if (failure !== undefined) return Promise.resolve(nothing);
    const known = fromHeld(offset, { length: 2 });
    if (known !== undefined) return Promise.resolve(held.bytes.subarray(offset - held.offset));
    if (!canFetch(offset, { length: 2 })) return Promise.resolve(nothing);
    return fetchFrom(offset, { length: LARGE_PIECE_BYTES });
  }

  function canFetch(offset: number, piece: PieceOptions): boolean {
    if (offset < 0 || offset + piece.length > size) fail("broken");
    if (piece.length > bytesLeft) fail("header-too-large");
    return failure === undefined;
  }

  async function fetchFrom(offset: number, piece: PieceOptions): Promise<Uint8Array> {
    const wanted = Math.min(piece.length, size - offset, bytesLeft);
    bytesLeft -= wanted;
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
