import { Readable } from "node:stream";
import type { ByteRange, DriveWriter, RangeRead } from "../../src/ports/drive-store.ts";

/** The size of a block on a real drive, and so of the pieces a read hands out. */
const PIECE_BYTES = 65_536;

/** A file as the fake keeps it. `clearedSize` is set when its bytes are not on this device. */
export interface FakeFile {
  bytes: Uint8Array;
  metadata: Record<string, unknown>;
  clearedSize?: number;
}

function* piecesOf(bytes: Uint8Array): Generator<Uint8Array> {
  for (let at = 0; at < bytes.length; at += PIECE_BYTES) yield bytes.slice(at, at + PIECE_BYTES);
}

export function readFakeRange(file: FakeFile | undefined, range: ByteRange): RangeRead {
  if (!file) return { kind: "missing" };
  const { metadata } = file;
  const size = file.clearedSize ?? file.bytes.length;
  if (range.start >= size) return { kind: "outside", size, metadata };
  if (file.clearedSize !== undefined) return { kind: "timedOut" };
  const end = Math.min(range.end, size - 1);
  const stream = Readable.from(piecesOf(file.bytes.subarray(range.start, end + 1)));
  return { kind: "open", size, metadata, start: range.start, end, stream };
}

/** A writer that keeps nothing: the file never reaches the drive. */
export const lostWriter: DriveWriter = {
  write: async () => {},
  end: async () => {},
  abort: async () => {},
};

/** `save` stores the whole file; nothing reaches the drive before `end`. */
export function openFakeWriter(save: (bytes: Uint8Array) => Promise<void>): DriveWriter {
  const pieces: Uint8Array[] = [];
  let open = true;
  function assertOpen(): void {
    if (!open) throw new Error("drive writer is closed");
  }
  return {
    async write(chunk) {
      assertOpen();
      pieces.push(new Uint8Array(chunk));
    },
    async end() {
      assertOpen();
      open = false;
      await save(Buffer.concat(pieces));
    },
    async abort() {
      open = false;
      pieces.length = 0;
    },
  };
}
