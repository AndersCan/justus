import { readFourcc, readU32, readU64 } from "./byte-fields";

/** One box inside a container. payload is a view into the input, not a copy. */
export interface Box {
  type: string;
  payload: Uint8Array;
}

/** Boxes still allowed to be parsed. One budget is shared by every container read from a file. */
export interface BoxBudget {
  remaining: number;
}

interface BoxSpan {
  box: Box;
  end: number;
}

const SHORT_HEADER_BYTES = 8;
const LARGE_HEADER_BYTES = 16;
const LARGE_SIZE_MARKER = 1;
const TERMINATOR_BYTES = 4;

/** Options for childBoxes. The budget is shared across the whole file. */
export interface ChildBoxesOptions {
  budget: BoxBudget;
}

interface TerminatorOptions {
  offset: number;
}

interface BoxSpanOptions {
  offset: number;
}

/** Splits a container payload into boxes that tile it exactly. undefined when the layout is broken or the budget runs out. */
export function childBoxes(bytes: Uint8Array, options: ChildBoxesOptions): Box[] | undefined {
  const boxes: Box[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    if (isTrailingTerminator(bytes, { offset })) {
      break;
    }
    const span = readBoxSpan(bytes, { offset });
    const hasBudget = options.budget.remaining >= 1;
    if (span === undefined || !hasBudget) {
      return undefined;
    }
    options.budget.remaining -= 1;
    boxes.push(span.box);
    offset = span.end;
  }
  return boxes;
}

/** QuickTime files end a container with four zero bytes. Only that exact tail is allowed. */
function isTrailingTerminator(bytes: Uint8Array, options: TerminatorOptions): boolean {
  const isAtEnd = bytes.length - options.offset === TERMINATOR_BYTES;
  return isAtEnd && readU32(bytes, options.offset) === 0;
}

function readBoxSpan(bytes: Uint8Array, options: BoxSpanOptions): BoxSpan | undefined {
  const offset = options.offset;
  const available = bytes.length - offset;
  if (available < SHORT_HEADER_BYTES) {
    return undefined;
  }
  const sizeField = readU32(bytes, offset);
  const isLarge = sizeField === LARGE_SIZE_MARKER;
  if (isLarge && available < LARGE_HEADER_BYTES) {
    return undefined;
  }
  const headerBytes = isLarge ? LARGE_HEADER_BYTES : SHORT_HEADER_BYTES;
  const size = isLarge ? readU64(bytes, offset + SHORT_HEADER_BYTES) : sizeField;
  if (size === undefined) {
    return undefined;
  }
  const isTooSmall = size < headerBytes;
  const isTooLarge = size > available;
  if (isTooSmall || isTooLarge) {
    return undefined;
  }
  const type = readFourcc(bytes, offset + 4);
  const payload = bytes.subarray(offset + headerBytes, offset + size);
  return { box: { type, payload }, end: offset + size };
}
