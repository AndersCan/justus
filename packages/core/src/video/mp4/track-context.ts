import { type Box, type BoxBudget, childBoxes } from "./child-boxes";

/** State shared by every box read while parsing one track. */
export interface TrackContext {
  budget: BoxBudget;
  movieTimescale: number;
  foreign: string[];
  spare: Uint8Array[];
}

/** Known box types to keep, and the track context that collects the rest. */
export interface CollectOptions {
  context: TrackContext;
  known: readonly string[];
}

/** The box type to look for. */
export interface BoxTypeOptions {
  boxType: string;
}

const SPARE_BOX_TYPES = ["free", "skip"];

/** Splits a container payload. Known boxes are returned; free and skip payloads go to spare; other types go to foreign. undefined when the layout is broken. */
export function collectBoxes(payload: Uint8Array, options: CollectOptions): Box[] | undefined {
  const boxes = childBoxes(payload, { budget: options.context.budget });
  if (boxes === undefined) {
    return undefined;
  }
  const knownBoxes: Box[] = [];
  for (const box of boxes) {
    if (options.known.includes(box.type)) {
      knownBoxes.push(box);
    } else if (SPARE_BOX_TYPES.includes(box.type)) {
      options.context.spare.push(box.payload);
    } else {
      options.context.foreign.push(box.type);
    }
  }
  return knownBoxes;
}

/** The first box of a type, or undefined. Repeats are checked by the caller. */
export function findBox(boxes: Box[], options: BoxTypeOptions): Box | undefined {
  for (const box of boxes) {
    if (box.type === options.boxType) {
      return box;
    }
  }
  return undefined;
}

/** How many boxes of a type are in the list. */
export function countBoxes(boxes: Box[], options: BoxTypeOptions): number {
  let count = 0;
  for (const box of boxes) {
    if (box.type === options.boxType) {
      count += 1;
    }
  }
  return count;
}
