import { readU32 } from "./byte-fields";
import { childBoxes } from "./child-boxes";
import type { Box, BoxBudget } from "./child-boxes";
import { type BoxTypeOptions, countBoxes, findBox } from "./track-context";

const FULL_BOX_HEADER_BYTES = 8;
const SELF_CONTAINED_FLAG = 1;

/** The box of this type when it appears exactly once. Missing and repeated both give undefined. */
export function onlyBox(boxes: Box[], options: BoxTypeOptions): Box | undefined {
  return countBoxes(boxes, options) === 1 ? findBox(boxes, options) : undefined;
}

/** A full box holding a count of 1 and then one box: the shape of stsd and dref. */
export function readSingleEntry(payload: Uint8Array, budget: BoxBudget): Box | undefined {
  if (readU32(payload, 4) !== 1) {
    return undefined;
  }
  const boxes = childBoxes(payload.subarray(FULL_BOX_HEADER_BYTES), { budget });
  return boxes && boxes.length === 1 ? boxes[0] : undefined;
}

/** dref: exactly one entry, and that entry is self-contained (flags bit 1), so no media is fetched from another file. */
export function readDref(payload: Uint8Array, budget: BoxBudget): boolean {
  const entry = readSingleEntry(payload, budget);
  return (
    entry !== undefined && (readU32(entry.payload, 0) & SELF_CONTAINED_FLAG) === SELF_CONTAINED_FLAG
  );
}
