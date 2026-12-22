import type { ByteRange, RangeRead } from "../ports/drive-store";
import type { VideoSource } from "./video-viewer";

/** What an answer reads and sends at a time: the size of a stored block. */
export const PIECE_BYTES = 64 * 1024;

/** No file is this long, so reading here answers with the size and fetches no bytes. */
const PAST_ANY_END = Number.MAX_SAFE_INTEGER;

/** "late": the bytes did not come in time. */
export type Piece =
  | { kind: "bytes"; bytes: Uint8Array; next: number }
  | { kind: "missing" }
  | { kind: "late" };

export interface ReadSizeOptions {
  timeoutMs: number;
}

export interface ReadPieceOptions extends ByteRange {
  /** Length of the file being answered; one of another length has taken its place, so it is "missing". */
  size: number;
  timeoutMs: number;
}

/** Finds the size of a video without fetching any of it. */
export function readSize(source: VideoSource, options: ReadSizeOptions): Promise<RangeRead> {
  return source.readRange({ start: PAST_ANY_END, end: PAST_ANY_END, ...options });
}

/**
 * Reads from `start` to the end of its stored block, or to `end` when that comes first. The read
 * is over when this resolves, so an answer the player does not take holds no read open.
 */
export async function readPiece(source: VideoSource, options: ReadPieceOptions): Promise<Piece> {
  const { start, size, timeoutMs } = options;
  const blockEnd = (Math.floor(start / PIECE_BYTES) + 1) * PIECE_BYTES - 1;
  const end = Math.min(options.end, blockEnd);
  const read = await source.readRange({ start, end, timeoutMs });
  if (read.kind === "timedOut") return { kind: "late" };
  if (read.kind !== "open") return { kind: "missing" };
  if (read.size !== size) {
    read.stream.destroy();
    return { kind: "missing" };
  }
  const chunks: Uint8Array[] = [];
  try {
    for await (const chunk of read.stream) chunks.push(chunk);
  } catch (thrown: unknown) {
    if (isTimeout(thrown)) return { kind: "late" };
    throw thrown;
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length !== end - start + 1) return { kind: "late" };
  return { kind: "bytes", bytes, next: end + 1 };
}

function isTimeout(thrown: unknown): boolean {
  return thrown instanceof Error && "code" in thrown && thrown.code === "REQUEST_TIMEOUT";
}
