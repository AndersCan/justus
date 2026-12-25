import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vite-plus/test";
import { box, concat, fixture, patchBox, words } from "./testing-mp4";

/*
 * Files built to cost the most within the caps: a 16 MiB index, 800,000 samples a track and 2000
 * boxes. Each is checked in a worker whose heap is limited, which ends in an error when it runs out.
 */
const SAMPLES = 800_000;
const PICTURES = 72_000;
/** One more runs out of boxes and is refused sooner. */
const MAX_TRACKS = 85;
const LENGTH_MS = 2_400_000;
/** Twice what the checks need: they pass with 96 MB of old space and fail with 64. */
const HEAP_LIMITS = { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 16 };
/** A full table takes about 2.2 s on a busy runner. Time grows with the table, so a check that reads it again for each row takes minutes. */
const MAX_CHECK_MS = 6000;

/** Loads the checks from source, times both on the file it is given, and posts the answers. */
const WORKER_CODE = `
const { registerHooks } = require("node:module");
const { parentPort, workerData } = require("node:worker_threads");
registerHooks({
  resolve: (name, context, next) =>
    next(name.startsWith(".") && !name.endsWith(".ts") ? name + ".ts" : name, context),
});
async function run() {
  const { validateVideo } = await import(workerData.folder + "validate-video.ts");
  const { checkRemux } = await import(workerData.folder + "check-remux.ts");
  const { VIDEO_PROFILES } = await import(workerData.folder + "profiles.ts");
  const { bytes } = workerData;
  const file = {
    size: bytes.length,
    read: async (offset, length) => bytes.subarray(offset, offset + length),
  };
  const options = { profile: VIDEO_PROFILES.default };
  const started = performance.now();
  const validated = await validateVideo(file, options);
  const copied = await checkRemux(file, options);
  parentPort.postMessage({
    answers: [validated.reason ?? "ok", copied.reason ?? "remux"],
    elapsedMs: performance.now() - started,
  });
}
run();
`;

/** What validateVideo and checkRemux said. */
type Answers = [validated: string, copied: string];

interface Verdict {
  answers: Answers;
  elapsedMs: number;
}

/** The 32-bit values of one table entry, by its index. */
interface TableOptions {
  entryAt: (index: number) => number[];
}

/** The boxes that follow stsd in one track. */
interface TrackTables {
  tables: Uint8Array[];
}

function checkInWorker(bytes: Uint8Array): Promise<Verdict> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_CODE, {
      eval: true,
      execArgv: [],
      resourceLimits: HEAP_LIMITS,
      workerData: { bytes, folder: new URL("./", import.meta.url).href },
    });
    worker.once("message", resolve);
    worker.once("error", reject);
  });
}

/** An entry count, then that many entries. */
function table(count: number, options: TableOptions): Uint8Array {
  const entryBytes = options.entryAt(0).length * 4;
  const bytes = new Uint8Array(4 + count * entryBytes);
  bytes.set(words(count));
  for (let index = 0; index < count; index += 1) {
    bytes.set(words(...options.entryAt(index)), 4 + index * entryBytes);
  }
  return bytes;
}

function splitBoxes(bytes: Uint8Array): Uint8Array[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: Uint8Array[] = [];
  let start = 0;
  while (start < bytes.length) {
    const end = start + view.getUint32(start);
    boxes.push(bytes.subarray(start, end));
    start = end;
  }
  return boxes;
}

const [fileType, , , index = new Uint8Array()] = splitBoxes(fixture("moov-last.mp4"));
const [movieHeader, videoTrack, audioTrack] = splitBoxes(index.subarray(8));

/** A track with other tables and no edit list. */
function withTables(track: Uint8Array, options: TrackTables): Uint8Array {
  const whole = patchBox(track, { path: ["trak", "edts"], edit: () => undefined });
  return patchBox(whole, {
    path: ["trak", "mdia", "minf", "stbl"],
    edit: (payload) => concat(...splitBoxes(payload).slice(0, 1), ...options.tables),
  });
}

/** A forty-minute file: its media is zeros, with sound first and pictures after it. */
function fileWith(...tracks: Uint8Array[]): Uint8Array {
  const header = patchBox(movieHeader, {
    path: ["mvhd"],
    edit: (payload) => concat(payload.subarray(0, 16), words(LENGTH_MS), payload.subarray(20)),
  });
  const media = box("mdat", new Uint8Array(SAMPLES + PICTURES));
  return concat(fileType, media, box("moov", header, ...tracks));
}

const mediaStart = fileType.length + 8;
const flags = words(0);
const oneChunk = [
  box("stsc", words(0, 1, 1, SAMPLES, 1)),
  box("stco", words(0, 1, mediaStart)),
  box("stsz", words(0, 1, SAMPLES)),
];

/** Every sample has its own length, show time and keyframe entry: the index has just the room. */
function fullTimeTables(): Uint8Array {
  const tables = [
    box("stts", flags, table(SAMPLES, { entryAt: (sample) => [1, 512 + (sample % 2)] })),
    box("ctts", flags, table(SAMPLES, { entryAt: (sample) => [1, 1024 * (sample % 3)] })),
    box("stss", flags, table(SAMPLES, { entryAt: (sample) => [sample + 1] })),
    ...oneChunk,
  ];
  return fileWith(withTables(videoTrack, { tables }));
}

/** As many chunk offsets as the index has room for. */
function fullChunkTable(): Uint8Array {
  const tables = [
    box("stts", words(0, 1, SAMPLES, 512)),
    box("stsc", words(0, 1, 1, 1, 1)),
    box("stsz", words(0, 1, SAMPLES)),
    box("stco", flags, table(4_190_000, { entryAt: (chunk) => [chunk] })),
  ];
  return fileWith(withTables(videoTrack, { tables }));
}

/** Small tracks that each claim every sample they may. */
function manyTracks(): Uint8Array {
  const tables = [box("stts", words(0, 1, SAMPLES, 512)), ...oneChunk];
  const track = withTables(audioTrack, { tables });
  return fileWith(...Array.from({ length: MAX_TRACKS }, () => track));
}

/** Passes every rule: uneven pictures out of order, and sound in 800,000 chunks stored backwards. */
function scatteredClip(): Uint8Array {
  const pictures = [
    box("stts", flags, table(PICTURES, { entryAt: () => [1, 512] })),
    box("ctts", flags, table(PICTURES, { entryAt: (sample) => [1, 1024 * (1 - (sample % 2))] })),
    box("stsz", words(0, 1, PICTURES)),
    box("stsc", words(0, 1, 1, PICTURES, 1)),
    box("stco", words(0, 1, mediaStart + SAMPLES)),
  ];
  const sound = [
    box("stts", flags, table(SAMPLES, { entryAt: () => [1, 144] })),
    box("stsz", words(0, 0), table(SAMPLES, { entryAt: () => [1] })),
    box("stsc", words(0, 1, 1, 1, 1)),
    box("stco", flags, table(SAMPLES, { entryAt: (chunk) => [mediaStart + SAMPLES - 1 - chunk] })),
  ];
  return fileWith(
    withTables(videoTrack, { tables: pictures }),
    withTables(audioTrack, { tables: sound }),
  );
}

describe("the largest tables the caps allow", () => {
  it.each<[string, Uint8Array, Answers]>([
    ["full time tables", fullTimeTables(), ["frame-rate", "frame-rate"]],
    ["a full chunk table", fullChunkTable(), ["malformed", "malformed"]],
    ["as many tracks as the box count allows", manyTracks(), ["extra-track", "extra-track"]],
    ["a clip that passes with scattered sound", scatteredClip(), ["ok", "remux"]],
  ])("answers for %s in bounded memory and time", async (_name, bytes, answers) => {
    const verdict = await checkInWorker(bytes);
    expect(verdict.answers).toEqual(answers);
    expect(verdict.elapsedMs).toBeLessThan(MAX_CHECK_MS);
  });
});
