import { readU32 } from "./byte-fields";
import type { Box } from "./child-boxes";
import {
  ENTRY_TABLE_HEADER_BYTES,
  readChunkOffsets,
  readChunkRuns,
  runsHoldSamples,
  SIZE_TABLE_HEADER_BYTES,
} from "./chunk-ranges";
import type { SampleTable } from "./sample-table-types";

/** Upper bound on samples in one track: over four hours of sound, or three and a half of 60 pictures a second. Every count is checked against it before it sizes a loop or an array. */
export const MAX_SAMPLES = 800_000;

const REQUIRED_TYPES: string[] = ["stts", "stsz", "stsc"];
const TABLE_TYPES: string[] = ["stts", "ctts", "stsz", "stsc", "stco", "co64", "stss"];
const RUN_ENTRY_BYTES = 8;
const TWO_TO_THE_31 = 2147483648;
const TWO_TO_THE_32 = 4294967296;

interface RunEntry {
  count: number;
  perSample: number;
}

interface RunOptions {
  samples: number;
  signed: boolean;
}

interface SumSampleSizesOptions {
  samples: number;
}

interface ReadKeyframesOptions {
  samples: number;
}

interface ShownSpanOptions {
  composition: RunEntry[];
}

interface WalkPicturesOptions extends ShownSpanOptions {
  /** Called once per sample, in decode order, with when it shows and how long it lasts. */
  visit: (shownAt: number, length: number) => void;
}

type ShownSpan = Pick<SampleTable, "firstOffset" | "shownDuration">;

interface LongestKeyframeGapOptions {
  keyframes: number[] | undefined;
  duration: number;
}

interface TimeBeforeOptions {
  walk: TimeWalk;
  sample: number;
}

interface ReadSigned32Options {
  offset: number;
}

interface TimeWalk {
  runIndex: number;
  leftInRun: number;
  time: number;
  nextSample: number;
}

/** Parses the sample tables of one track. undefined when a table is missing, repeated, malformed or disagrees with the others. */
export function parseSampleTable(boxes: Box[]): SampleTable | undefined {
  const tables = indexTables(boxes);
  if (tables === undefined) {
    return undefined;
  }
  const sizes = tables.get("stsz");
  const timing = tables.get("stts");
  const runPayload = tables.get("stsc");
  const wide = tables.has("co64");
  const offsetPayload = tables.get(wide ? "co64" : "stco");
  if (sizes === undefined || timing === undefined || runPayload === undefined) {
    return undefined;
  }
  if (offsetPayload === undefined) {
    return undefined;
  }
  const samples = readU32(sizes, 8);
  if (samples < 1 || samples > MAX_SAMPLES) {
    return undefined;
  }
  const bytes = sumSampleSizes(sizes, { samples });
  const timeRuns = readRunTable(timing, { samples, signed: false });
  if (bytes === undefined || timeRuns === undefined) {
    return undefined;
  }
  let duration = 0;
  for (const run of timeRuns) {
    duration += run.count * run.perSample;
  }
  if (duration < 1) {
    return undefined;
  }
  const chunks = readChunkOffsets(offsetPayload, { wide });
  const chunkRunList = readChunkRuns(runPayload);
  if (chunks === undefined || chunkRunList === undefined) {
    return undefined;
  }
  if (!runsHoldSamples(chunkRunList, { chunkCount: chunks.length, samples })) {
    return undefined;
  }
  const compositionPayload = tables.get("ctts");
  const composition: RunEntry[] | undefined =
    compositionPayload === undefined
      ? []
      : readRunTable(compositionPayload, { samples, signed: true });
  if (composition === undefined) {
    return undefined;
  }
  const keyframePayload = tables.get("stss");
  const keyframes =
    keyframePayload === undefined ? undefined : readKeyframes(keyframePayload, { samples });
  if (keyframePayload !== undefined && keyframes === undefined) {
    return undefined;
  }
  return {
    samples,
    duration,
    bytes,
    ...shownSpan(timeRuns, { composition }),
    longestKeyframeGap: longestKeyframeGap(timeRuns, { keyframes, duration }),
    tables,
  };
}

/** Collects the known tables by type. undefined on a repeat, on both stco and co64, or when a required table is absent. */
function indexTables(boxes: Box[]): Map<string, Uint8Array> | undefined {
  const tables = new Map<string, Uint8Array>();
  for (const box of boxes) {
    if (!TABLE_TYPES.includes(box.type)) {
      continue;
    }
    if (tables.has(box.type)) {
      return undefined;
    }
    tables.set(box.type, box.payload);
  }
  for (const type of REQUIRED_TYPES) {
    if (!tables.has(type)) {
      return undefined;
    }
  }
  const hasExactlyOneOffsetTable = tables.has("stco") !== tables.has("co64");
  return hasExactlyOneOffsetTable ? tables : undefined;
}

/** Total bytes of all samples. A non-zero stsz size is constant and comes with no table; zero needs one u32 per sample. */
function sumSampleSizes(payload: Uint8Array, options: SumSampleSizesOptions): number | undefined {
  const constantSize = readU32(payload, 4);
  if (constantSize !== 0) {
    return payload.length === SIZE_TABLE_HEADER_BYTES ? constantSize * options.samples : undefined;
  }
  if (payload.length !== SIZE_TABLE_HEADER_BYTES + 4 * options.samples) {
    return undefined;
  }
  let bytes = 0;
  for (let index = 0; index < options.samples; index += 1) {
    bytes += readU32(payload, SIZE_TABLE_HEADER_BYTES + index * 4);
  }
  return bytes;
}

/** Reads stts or ctts (count, value) entries. undefined unless they fill the payload and the counts sum to samples. */
function readRunTable(payload: Uint8Array, options: RunOptions): RunEntry[] | undefined {
  const entryCount = readU32(payload, 4);
  if (payload.length !== ENTRY_TABLE_HEADER_BYTES + RUN_ENTRY_BYTES * entryCount) {
    return undefined;
  }
  const runs: RunEntry[] = [];
  let total = 0;
  for (let index = 0; index < entryCount; index += 1) {
    const offset = ENTRY_TABLE_HEADER_BYTES + index * RUN_ENTRY_BYTES;
    const count = readU32(payload, offset);
    total += count;
    if (count === 0 || total > options.samples) {
      return undefined;
    }
    const perSample = options.signed
      ? readSigned32(payload, { offset: offset + 4 })
      : readU32(payload, offset + 4);
    runs.push({ count, perSample });
  }
  return total === options.samples ? runs : undefined;
}

/** Reads stss sample numbers (1-based). They must rise, stay within the samples and start at 1. */
function readKeyframes(payload: Uint8Array, options: ReadKeyframesOptions): number[] | undefined {
  const entryCount = readU32(payload, 4);
  if (entryCount === 0 || entryCount > options.samples) {
    return undefined;
  }
  if (payload.length !== ENTRY_TABLE_HEADER_BYTES + 4 * entryCount) {
    return undefined;
  }
  const keyframes: number[] = [];
  let previous = 0;
  for (let index = 0; index < entryCount; index += 1) {
    const sample = readU32(payload, ENTRY_TABLE_HEADER_BYTES + index * 4);
    if (sample <= previous || sample > options.samples) {
      return undefined;
    }
    keyframes.push(sample);
    previous = sample;
  }
  return keyframes[0] === 1 ? keyframes : undefined;
}

/** Longest time between keyframes, the last keyframe to the end included. Without stss every sample is a keyframe. */
function longestKeyframeGap(runs: RunEntry[], options: LongestKeyframeGapOptions): number {
  let longest = 0;
  if (options.keyframes === undefined) {
    for (const run of runs) {
      if (run.count > 0 && run.perSample > longest) {
        longest = run.perSample;
      }
    }
    return longest;
  }
  const walk: TimeWalk = { runIndex: 0, leftInRun: runs[0]?.count ?? 0, time: 0, nextSample: 1 };
  let previousTime = 0;
  for (const sample of options.keyframes) {
    const time = timeBefore(runs, { walk, sample });
    longest = Math.max(longest, time - previousTime);
    previousTime = time;
  }
  return Math.max(longest, options.duration - previousTime);
}

/**
 * When the first picture shows and how long all pictures take. Looks at every sample, since one
 * large offset on the first sample would otherwise pass off a cut as a normal start.
 */
function shownSpan(runs: RunEntry[], options: ShownSpanOptions): ShownSpan {
  let earliest = Infinity;
  let latest = -Infinity;
  walkPictures(runs, {
    composition: options.composition,
    visit: (shownAt, length) => {
      earliest = Math.min(earliest, shownAt);
      latest = Math.max(latest, shownAt + length);
    },
  });
  return { firstOffset: earliest, shownDuration: latest - earliest };
}

/** When each picture of a parsed table shows, in track units, first to last. */
export function pictureTimes(table: SampleTable): Float64Array {
  const { samples, tables } = table;
  const timing = tables.get("stts");
  const composition = tables.get("ctts");
  const runs = timing && readRunTable(timing, { samples, signed: false });
  const offsets = composition && readRunTable(composition, { samples, signed: true });
  const times = new Float64Array(samples);
  let index = 0;
  walkPictures(runs ?? [], {
    composition: offsets ?? [],
    visit: (shownAt) => {
      times[index] = shownAt;
      index += 1;
    },
  });
  return times.sort();
}

function walkPictures(runs: RunEntry[], options: WalkPicturesOptions): void {
  let time = 0;
  let offsetIndex = 0;
  let leftInOffset = options.composition[0]?.count ?? Infinity;
  for (const run of runs) {
    for (let index = 0; index < run.count; index += 1) {
      if (leftInOffset === 0) {
        offsetIndex += 1;
        leftInOffset = options.composition[offsetIndex]?.count ?? Infinity;
      }
      options.visit(time + (options.composition[offsetIndex]?.perSample ?? 0), run.perSample);
      time += run.perSample;
      leftInOffset -= 1;
    }
  }
}

/** Decode time before a 1-based sample. Walks whole runs at once, so the cost is linear in runs plus keyframes. */
function timeBefore(runs: RunEntry[], options: TimeBeforeOptions): number {
  const { walk, sample } = options;
  while (walk.nextSample < sample) {
    const run = runs[walk.runIndex];
    if (run === undefined) {
      return walk.time;
    }
    if (walk.leftInRun === 0) {
      walk.runIndex += 1;
      walk.leftInRun = runs[walk.runIndex]?.count ?? 0;
      continue;
    }
    const step = Math.min(walk.leftInRun, sample - walk.nextSample);
    walk.time += step * run.perSample;
    walk.leftInRun -= step;
    walk.nextSample += step;
  }
  return walk.time;
}

function readSigned32(bytes: Uint8Array, options: ReadSigned32Options): number {
  const unsignedBits = readU32(bytes, options.offset);
  return unsignedBits >= TWO_TO_THE_31 ? unsignedBits - TWO_TO_THE_32 : unsignedBits;
}
