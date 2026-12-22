import { readU32, readU64 } from "./byte-fields";
import type { SampleTable } from "./sample-table-types";

/** A chunk's bytes in the file. end is exclusive. */
export interface ChunkRange {
  start: number;
  end: number;
}

/** One stsc entry: from firstChunk (1-based) on, every chunk holds samplesPerChunk samples. */
export interface ChunkRun {
  firstChunk: number;
  samplesPerChunk: number;
}

/** Bytes before the entries of stts, ctts, stsc, stco, co64 and stss: version/flags and entry count. */
export const ENTRY_TABLE_HEADER_BYTES = 8;
/** Bytes before the per-sample sizes of stsz: version/flags, sample size and sample count. */
export const SIZE_TABLE_HEADER_BYTES = 12;

const STSC_ENTRY_BYTES = 12;

interface OffsetOptions {
  wide: boolean;
}

interface RunsHoldSamplesOptions {
  chunkCount: number;
  samples: number;
}

interface SampleSizeAtOptions {
  index: number;
}

/** Reads stsc. undefined when the entries do not fill the payload, do not rise from chunk 1, or hold no samples. */
export function readChunkRuns(payload: Uint8Array): ChunkRun[] | undefined {
  const entryCount = readU32(payload, 4);
  if (payload.length !== ENTRY_TABLE_HEADER_BYTES + STSC_ENTRY_BYTES * entryCount) {
    return undefined;
  }
  const runs: ChunkRun[] = [];
  let previousFirst = 0;
  for (let index = 0; index < entryCount; index += 1) {
    const offset = ENTRY_TABLE_HEADER_BYTES + index * STSC_ENTRY_BYTES;
    const firstChunk = readU32(payload, offset);
    const samplesPerChunk = readU32(payload, offset + 4);
    const describedBy = readU32(payload, offset + 8);
    const isUnusable = samplesPerChunk === 0 || describedBy !== 1;
    if (firstChunk <= previousFirst || isUnusable) {
      return undefined;
    }
    if (index === 0 && firstChunk !== 1) {
      return undefined;
    }
    runs.push({ firstChunk, samplesPerChunk });
    previousFirst = firstChunk;
  }
  return runs;
}

/** Reads stco (4-byte) or co64 (8-byte) offsets. undefined when the length is not exact or a value is above Number.MAX_SAFE_INTEGER. */
export function readChunkOffsets(
  payload: Uint8Array,
  options: OffsetOptions,
): number[] | undefined {
  const width = options.wide ? 8 : 4;
  const entryCount = readU32(payload, 4);
  if (payload.length !== ENTRY_TABLE_HEADER_BYTES + width * entryCount) {
    return undefined;
  }
  const offsets: number[] = [];
  for (let index = 0; index < entryCount; index += 1) {
    const offset = ENTRY_TABLE_HEADER_BYTES + index * width;
    const chunkStart = options.wide ? readU64(payload, offset) : readU32(payload, offset);
    if (chunkStart === undefined) {
      return undefined;
    }
    offsets.push(chunkStart);
  }
  return offsets;
}

/** True when the runs cover chunks 1..chunkCount and hold exactly samples samples. Runs must be rising from 1. */
export function runsHoldSamples(runs: ChunkRun[], options: RunsHoldSamplesOptions): boolean {
  let total = 0;
  for (const [index, run] of runs.entries()) {
    const nextRun = runs[index + 1];
    const chunkEnd = nextRun === undefined ? options.chunkCount + 1 : nextRun.firstChunk;
    if (chunkEnd <= run.firstChunk) {
      return false;
    }
    total += (chunkEnd - run.firstChunk) * run.samplesPerChunk;
    if (total > options.samples) {
      return false;
    }
  }
  return total === options.samples;
}

/** Size of one sample from stsz. A non-zero header size is constant for every sample. */
export function sampleSizeAt(payload: Uint8Array, options: SampleSizeAtOptions): number {
  const constantSize = readU32(payload, 4);
  return constantSize !== 0
    ? constantSize
    : readU32(payload, SIZE_TABLE_HEADER_BYTES + options.index * 4);
}

/** Byte span of every chunk, in table order. undefined when a span would pass Number.MAX_SAFE_INTEGER. */
export function chunkRanges(table: SampleTable): ChunkRange[] | undefined {
  const wide = table.tables.has("co64");
  const offsetPayload = table.tables.get(wide ? "co64" : "stco");
  const runPayload = table.tables.get("stsc");
  const sizePayload = table.tables.get("stsz");
  if (offsetPayload === undefined || runPayload === undefined || sizePayload === undefined) {
    return undefined;
  }
  const offsets = readChunkOffsets(offsetPayload, { wide });
  const runs = readChunkRuns(runPayload);
  if (offsets === undefined || runs === undefined) {
    return undefined;
  }
  if (!runsHoldSamples(runs, { chunkCount: offsets.length, samples: table.samples })) {
    return undefined;
  }
  const ranges: ChunkRange[] = [];
  let runIndex = 0;
  let sample = 0;
  for (const [chunkIndex, start] of offsets.entries()) {
    const chunkNumber = chunkIndex + 1;
    let nextRun = runs[runIndex + 1];
    while (nextRun !== undefined && nextRun.firstChunk <= chunkNumber) {
      runIndex += 1;
      nextRun = runs[runIndex + 1];
    }
    const run = runs[runIndex];
    if (run === undefined) {
      return undefined;
    }
    let end = start;
    for (let count = 0; count < run.samplesPerChunk; count += 1) {
      end += sampleSizeAt(sizePayload, { index: sample });
      sample += 1;
    }
    if (end > Number.MAX_SAFE_INTEGER) {
      return undefined;
    }
    ranges.push({ start, end });
  }
  return ranges;
}
