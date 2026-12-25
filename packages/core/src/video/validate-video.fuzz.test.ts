import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import type { VideoFacts } from "./check-format";
import type { RemuxDecision } from "./check-remux";
import { checkRemux } from "./check-remux";
import type { VideoFile } from "./mp4/read-exactly";
import type { VideoProfile } from "./profiles";
import { VIDEO_LIMITS, VIDEO_PROFILES } from "./profiles";
import type { ValidateResult } from "./validate-video";
import { validateVideo } from "./validate-video";

const SEED = 20261222;
const ROUNDS = 3000;
const MAX_READS = 400;
const MAX_READ_BYTES = 4 * 1024 * 1024;
const TIME_BUDGET_MS = 5000;
const MIN_REASONS = 12;
const MUTATION_KINDS = 9;
const profile = VIDEO_PROFILES.default;
const fixtureDir = fileURLToPath(new URL("../../fixtures/video/", import.meta.url));
const BASE_FILES = ["clean.mp4", "moov-last.mp4", "silent.mp4", "gps-track.mp4"];
const bases = BASE_FILES.map((name) => new Uint8Array(readFileSync(fixtureDir + name)));
const CONTAINERS = ["moov", "trak", "mdia", "minf", "stbl", "edts", "udta"];
const SIZE_VALUES = [0, 1, 7, 8, 0xffffffff];
const COUNT_VALUES = [0xffffffff, 0x7fffffff];
const KNOWN_REASONS: readonly string[] = [
  "unreadable",
  "truncated",
  "not-mp4",
  "malformed",
  "fragmented",
  "index-too-big",
  "no-video-track",
  "extra-track",
  "metadata",
  "unexpected-box",
  "hidden-data",
  "video-codec",
  "video-profile",
  "video-level",
  "bit-depth",
  "chroma",
  "interlaced",
  "hdr",
  "pixel-shape",
  "rotation",
  "trimmed",
  "keyframe-gap",
  "audio-codec",
  "audio-channels",
  "picture-size",
  "frame-rate",
  "too-big",
  "bitrate",
  "full-range",
];

/** The longest a video record may say. */
const MAX_DURATION_MS = 86_400_000;

type Verdict = ValidateResult | RemuxDecision;
type Check = (file: VideoFile, options: { profile: VideoProfile }) => Promise<Verdict>;
interface Probe {
  reads: number;
  bytes: number;
  longest: number;
}
interface BoxSpan {
  type: string;
  start: number;
  end: number;
}
interface Step {
  bytes: Uint8Array;
  spans: BoxSpan[];
  target: BoxSpan;
  random: () => number;
}
interface Mutated {
  bytes: Uint8Array;
  delta: number;
}

const checks: readonly Check[] = [validateVideo, checkRemux];

/** Seeded 32-bit generator (mulberry32): one seed always gives the same rounds. */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function pickIndex(random: () => number, count: number): number {
  return Math.floor(random() * count);
}

function ensure(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

function writeUint32(bytes: Uint8Array, offset: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(offset, value);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

interface BoxRange {
  start: number;
  stop: number;
}

/** Lists boxes of a range and, recursively, of the known containers. Insane sizes end the walk. */
function listBoxes(bytes: Uint8Array, range: BoxRange): BoxSpan[] {
  const spans: BoxSpan[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = range.start;
  while (offset + 8 <= range.stop) {
    const size = view.getUint32(offset);
    const end = offset + size;
    if (size < 8 || end > range.stop) {
      break;
    }
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    spans.push({ type, start: offset, end });
    if (CONTAINERS.includes(type)) {
      spans.push(...listBoxes(bytes, { start: offset + 8, stop: end }));
    }
    offset = end;
  }
  return spans;
}

function flipMoovByte(step: Step): Uint8Array {
  const moov = step.spans.find((span) => span.type === "moov") ?? step.target;
  const copy = step.bytes.slice();
  const offset = moov.start + pickIndex(step.random, moov.end - moov.start);
  copy[offset] = pickIndex(step.random, 256);
  return copy;
}

function setSize(step: Step): Uint8Array {
  const copy = step.bytes.slice();
  const size = step.target.end - step.target.start;
  const choices = [...SIZE_VALUES, size + 1, size - 1];
  writeUint32(copy, step.target.start, choices[pickIndex(step.random, choices.length)]);
  return copy;
}

function swapTypes(step: Step): Uint8Array {
  const other = step.spans[pickIndex(step.random, step.spans.length)];
  const copy = step.bytes.slice();
  const ours = copy.slice(step.target.start + 4, step.target.start + 8);
  copy.set(copy.slice(other.start + 4, other.start + 8), step.target.start + 4);
  copy.set(ours, other.start + 4);
  return copy;
}

function setCount(step: Step): Uint8Array {
  const copy = step.bytes.slice();
  const offset = step.target.start + 12 + 4 * pickIndex(step.random, 3);
  if (offset + 4 <= step.target.end) {
    writeUint32(copy, offset, COUNT_VALUES[pickIndex(step.random, COUNT_VALUES.length)]);
  }
  return copy;
}

function deleteSpan(step: Step): Uint8Array {
  return concat(step.bytes.slice(0, step.target.start), step.bytes.slice(step.target.end));
}

function duplicateSpan(step: Step): Uint8Array {
  const { start, end } = step.target;
  return concat(step.bytes.slice(0, end), step.bytes.slice(start, end), step.bytes.slice(end));
}

function moveSpan(step: Step): Uint8Array {
  const { target } = step;
  const size = target.end - target.start;
  const hosts = step.spans.filter(
    (span) =>
      CONTAINERS.includes(span.type) &&
      span !== target &&
      !(span.start <= target.start && target.end <= span.end),
  );
  if (hosts.length === 0) {
    return step.bytes.slice();
  }
  const host = hosts[pickIndex(step.random, hosts.length)];
  const moved = step.bytes.slice(target.start, target.end);
  const rest = deleteSpan(step);
  const hostAt = host.start + 8;
  const insertAt = hostAt >= target.end ? hostAt - size : hostAt;
  return concat(rest.slice(0, insertAt), moved, rest.slice(insertAt));
}

function cutAt(step: Step): Uint8Array {
  return step.bytes.slice(0, 1 + pickIndex(step.random, step.bytes.length - 1));
}

const MUTATORS: readonly ((step: Step) => Uint8Array)[] = [
  flipMoovByte,
  setSize,
  swapTypes,
  setCount,
  deleteSpan,
  duplicateSpan,
  moveSpan,
  cutAt,
];

function declaredDelta(random: () => number): number {
  const raw = pickIndex(random, 2000) - 1000;
  return raw === 0 ? 1 : raw;
}

/** One mutation of a file. Mutations never write into the input. */
function mutateOnce(bytes: Uint8Array, random: () => number): Mutated {
  const spans = listBoxes(bytes, { start: 0, stop: bytes.length });
  if (spans.length === 0) {
    return { bytes, delta: 0 };
  }
  const kind = pickIndex(random, MUTATION_KINDS);
  if (kind === MUTATION_KINDS - 1) {
    return { bytes, delta: declaredDelta(random) };
  }
  const step: Step = { bytes, spans, target: spans[pickIndex(random, spans.length)], random };
  return { bytes: MUTATORS[kind](step), delta: 0 };
}

function mutateMany(base: Uint8Array, random: () => number): Mutated {
  const count = 1 + pickIndex(random, 4);
  let current: Mutated = { bytes: base, delta: 0 };
  for (let step = 0; step < count; step += 1) {
    const next = mutateOnce(current.bytes, random);
    current = { bytes: next.bytes, delta: current.delta + next.delta };
  }
  return current;
}

/** A file whose reads are counted; answers are sliced from the bytes, so they may be short. */
function probeFile(bytes: Uint8Array, declared: number, probe: Probe): VideoFile {
  return {
    size: declared,
    read: async (offset: number, length: number): Promise<Uint8Array> => {
      probe.reads += 1;
      probe.bytes += length;
      probe.longest = Math.max(probe.longest, length);
      return bytes.slice(offset, offset + length);
    },
  };
}

function checkFacts(facts: VideoFacts): void {
  const numbers = [facts.width, facts.height, facts.durationMs];
  ensure(
    numbers.every((measure) => Number.isFinite(measure)),
    `non-finite facts ${JSON.stringify(facts)}`,
  );
  const isPictureInRange = facts.width > 0 && facts.height > 0;
  ensure(
    isPictureInRange && facts.width <= profile.longSide && facts.height <= profile.longSide,
    `picture out of range ${JSON.stringify(facts)}`,
  );
  const isDurationInRange = facts.durationMs >= 0 && facts.durationMs <= MAX_DURATION_MS;
  ensure(isDurationInRange, `duration out of range ${JSON.stringify(facts)}`);
}

function noteReason(reason: string, reasons: Set<string>): void {
  reasons.add(reason);
  ensure(KNOWN_REASONS.includes(reason), `unknown reason ${reason}`);
}

function checkVerdict(verdict: Verdict, reasons: Set<string>): void {
  if ("ok" in verdict) {
    if (verdict.ok) {
      checkFacts(verdict.facts);
    } else {
      noteReason(verdict.reason, reasons);
    }
    return;
  }
  if (verdict.action === "remux") {
    checkFacts(verdict.facts);
  } else {
    noteReason(verdict.reason, reasons);
  }
}

function hostileAnswer(length: number, random: () => number): Promise<Uint8Array> {
  if (pickIndex(random, 3) === 0) {
    return Promise.reject(new Error("read failed"));
  }
  const count = pickIndex(random, length * 2 + 1);
  const garbage = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    garbage[index] = pickIndex(random, 256);
  }
  return Promise.resolve(garbage);
}

describe("validateVideo and checkRemux under seeded fuzz", () => {
  it("never throws and keeps reads, facts and reasons within the contract", async () => {
    const random = createRandom(SEED);
    const reasons = new Set<string>();
    const totals = { reads: 0, bytes: 0, worst: 0 };
    const started = performance.now();
    for (let round = 1; round <= ROUNDS; round += 1) {
      const base = bases[pickIndex(random, bases.length)];
      const mutated = mutateMany(base, random);
      const declared = Math.max(0, mutated.bytes.length + mutated.delta);
      const where = `seed ${SEED} round ${round}`;
      for (const check of checks) {
        const probe: Probe = { reads: 0, bytes: 0, longest: 0 };
        try {
          checkVerdict(
            await check(probeFile(mutated.bytes, declared, probe), { profile }),
            reasons,
          );
        } catch (error: unknown) {
          throw new Error(`${where}: ${describeError(error)}`);
        }
        ensure(probe.reads <= MAX_READS, `${where}: ${probe.reads} reads`);
        ensure(probe.longest <= MAX_READ_BYTES, `${where}: read of ${probe.longest} bytes`);
        totals.reads += probe.reads;
        totals.bytes += probe.bytes;
        totals.worst = Math.max(totals.worst, probe.reads);
      }
    }
    const elapsed = performance.now() - started;
    ensure(elapsed <= TIME_BUDGET_MS, `rounds took ${elapsed.toFixed(0)} ms`);
    ensure(reasons.size >= MIN_REASONS, `only ${reasons.size} reasons seen`);
    expect(reasons.size).toBeGreaterThanOrEqual(MIN_REASONS);
  }, 20000);

  it("answers with wrong length, rejects or garbage never throw", async () => {
    const random = createRandom(SEED + 1);
    const reasons = new Set<string>();
    for (let round = 1; round <= 300; round += 1) {
      const base = bases[pickIndex(random, bases.length)];
      const hostile: VideoFile = {
        size: base.length,
        read: (_offset: number, length: number) => hostileAnswer(length, random),
      };
      for (const check of checks) {
        try {
          checkVerdict(await check(hostile, { profile }), reasons);
        } catch (error: unknown) {
          throw new Error(`seed ${SEED + 1} round ${round}: ${describeError(error)}`);
        }
      }
    }
  }, 20000);
});
