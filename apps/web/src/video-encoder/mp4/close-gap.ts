import type { JobWriter } from "../shrink/shrink-job";

const HEADER_BYTES = 8;
/** Version, flags and count, in front of the places in a chunk table. */
const TABLE_HEAD_BYTES = 8;
const MOVE_BYTES = 1024 * 1024;
const CONTAINERS: readonly string[] = ["trak", "mdia", "minf", "stbl"];

interface ByteRange {
  start: number;
  end: number;
}

interface Box extends ByteRange {
  type: string;
}

interface ShiftOptions extends ByteRange {
  gapBytes: number;
}

/**
 * Mediabunny reserves room for the index before it knows its size, and fills the rest with an empty
 * box: 30 KB for a clip of a few seconds, which made its copy larger than the clip itself. This
 * moves the media over that box. A file with another layout is left as it is.
 */
export function closeGap(writer: JobWriter): void {
  const boxes = readTopBoxes(writer);
  const [index, gap, media] = boxes.slice(-3);
  const isReserved = index?.type === "moov" && gap?.type === "free" && media?.type === "mdat";
  if (!isReserved) {
    return;
  }
  const moov = writer.read(index.start, index.end - index.start);
  const gapBytes = gap.end - gap.start;
  shiftPlaces(viewOf(moov), { start: HEADER_BYTES, end: moov.byteLength, gapBytes });
  writer.write(moov, index.start);
  moveDown(writer, gap);
}

/** The boxes up to the media, which is the last one that Mediabunny writes. */
function readTopBoxes(writer: JobWriter): Box[] {
  const boxes: Box[] = [];
  let start = 0;
  while (boxes.at(-1)?.type !== "mdat") {
    const box = boxAt(viewOf(writer.read(start, HEADER_BYTES)), { offset: 0, start });
    if (!box) {
      break;
    }
    boxes.push(box);
    start = box.end;
  }
  return boxes;
}

interface BoxPlace {
  /** Of the header in the bytes at hand. */
  offset: number;
  /** Of the box in the range that is read. */
  start: number;
}

function boxAt(bytes: DataView, place: BoxPlace): Box | undefined {
  const { offset, start } = place;
  if (offset + HEADER_BYTES > bytes.byteLength) {
    return undefined;
  }
  const size = bytes.getUint32(offset);
  const letters = [4, 5, 6, 7].map((step) => bytes.getUint8(offset + step));
  const type = String.fromCharCode(...letters);
  // A box over 4 GB says 1 here; only the media can be that large, and nothing after it is read.
  const isWhole = size >= HEADER_BYTES || type === "mdat";
  return isWhole ? { type, start, end: start + size } : undefined;
}

/** Every chunk starts earlier by the bytes of the gap. */
function shiftPlaces(moov: DataView, options: ShiftOptions): void {
  let start = options.start;
  while (start < options.end) {
    const box = boxAt(moov, { offset: start, start });
    if (!box) {
      return;
    }
    const inside = { start: start + HEADER_BYTES, end: box.end, gapBytes: options.gapBytes };
    if (CONTAINERS.includes(box.type)) {
      shiftPlaces(moov, inside);
    } else if (box.type === "stco") {
      shiftShortPlaces(moov, inside);
    } else if (box.type === "co64") {
      shiftLongPlaces(moov, inside);
    }
    start = box.end;
  }
}

function shiftShortPlaces(moov: DataView, options: ShiftOptions): void {
  for (let at = options.start + TABLE_HEAD_BYTES; at < options.end; at += 4) {
    moov.setUint32(at, moov.getUint32(at) - options.gapBytes);
  }
}

function shiftLongPlaces(moov: DataView, options: ShiftOptions): void {
  for (let at = options.start + TABLE_HEAD_BYTES; at < options.end; at += 8) {
    moov.setBigUint64(at, moov.getBigUint64(at) - BigInt(options.gapBytes));
  }
}

function moveDown(writer: JobWriter, gap: ByteRange): void {
  let from = gap.end;
  let target = gap.start;
  while (true) {
    const piece = writer.read(from, MOVE_BYTES);
    if (piece.byteLength === 0) {
      break;
    }
    writer.write(piece, target);
    from += piece.byteLength;
    target += piece.byteLength;
  }
  writer.truncate(target);
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
