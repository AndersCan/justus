import { describe, expect, it } from "vite-plus/test";
import { checkRemux } from "./check-remux";
import { VIDEO_PROFILES } from "./profiles";
import { concat, fileOf, fixture, patchBox, words } from "./testing-mp4";
import { validateVideo } from "./validate-video";

/*
 * Every file here is a fixture written by ffmpeg, or one with a few fields changed. moov-last.mp4
 * has 75 pictures of 512 ticks at 15360 a second (2.5 s); its first picture shows at tick 1024.
 */
const OPTIONS = { profile: VIDEO_PROFILES.default };
const VIDEO = ["moov", "trak"];
const EDITS = [...VIDEO, "edts", "elst"];
const TABLES = [...VIDEO, "mdia", "minf", "stbl"];
const AVC_ENTRY = [...TABLES, "stsd", "avc1"];
const AVC_CONFIG = [...AVC_ENTRY, "avcC"];
const FRAME = 512;
const FRAMES = 75;
const SECOND = 15360;
const START = 1024;
const CLIP_MS = 2500;
const EMPTY = 0xffffffff;
const UNIT_RATE = 0x10000;

/** One table entry as the file stores it: how many samples, and the value each of them has. */
type Run = [count: number, value: number];
/** One edit: how long it plays in milliseconds, and the media tick it starts from. */
type Edit = [lengthMs: number, mediaTime: number];

/** Fields of an avcC box to overwrite, by byte offset. */
type ByteChanges = Record<number, number>;

interface AvcConfigOptions {
  edit: (payload: Uint8Array) => Uint8Array;
}

interface PadOptions {
  length: number;
}

function entries(rows: number[][]): Uint8Array {
  return words(0, rows.length, ...rows.flat());
}

function withEdits(...edits: Edit[]): Uint8Array {
  const rows = edits.map((edit) => [...edit, UNIT_RATE]);
  return patchBox(fixture("moov-last.mp4"), { path: EDITS, edit: () => entries(rows) });
}

function withOffsets(bytes: Uint8Array, ...runs: Run[]): Uint8Array {
  return patchBox(bytes, { path: [...TABLES, "ctts"], edit: () => entries(runs) });
}

/** Sample lengths in decode order. Every picture then shows as it is decoded, from tick 1024. */
function withLengths(...runs: Run[]): Uint8Array {
  const inOrder = withOffsets(fixture("moov-last.mp4"), [FRAMES, START]);
  return patchBox(inOrder, { path: [...TABLES, "stts"], edit: () => entries(runs) });
}

/** Moves each picture to the tick showAt gives, by its place in decode order. */
function withShowTimes(showAt: (index: number) => number): Uint8Array {
  const runs = Array.from({ length: FRAMES }, (_, index): Run => {
    const offset = START + showAt(index) - index * FRAME;
    return [1, offset >>> 0];
  });
  return withOffsets(fixture("moov-last.mp4"), ...runs);
}

function withAvcConfig(name: string, options: AvcConfigOptions): Uint8Array {
  return patchBox(fixture(name), { path: AVC_CONFIG, edit: options.edit });
}

function changeBytes(payload: Uint8Array, changes: ByteChanges): Uint8Array {
  return payload.map((byte, index) => changes[index] ?? byte);
}

function avcConfigOf(name: string): Uint8Array {
  let config = new Uint8Array();
  withAvcConfig(name, {
    edit: (payload) => {
      config = new Uint8Array(payload);
      return payload;
    },
  });
  return config;
}

/** Zeros in the spare box between index and media, so a shorter index leaves the media in place. */
function padIndex(bytes: Uint8Array, options: PadOptions): Uint8Array {
  return patchBox(bytes, { path: ["free"], edit: () => new Uint8Array(options.length) });
}

function withoutPixelShape(name: string): Uint8Array {
  const path = [...AVC_ENTRY, "pasp"];
  const bytes = fixture(name);
  return padIndex(patchBox(bytes, { path, edit: () => undefined }), { length: 16 });
}

function withHeaderLength(lengthMs: number): Uint8Array {
  return patchBox(fixture("moov-last.mp4"), {
    path: ["moov", "mvhd"],
    edit: (payload) => concat(payload.subarray(0, 16), words(lengthMs), payload.subarray(20)),
  });
}

/** The answers of both checks: "ok" and "remux", or the reason each one gives. */
async function judge(bytes: Uint8Array): Promise<[validated: string, copied: string]> {
  const validated = await validateVideo(fileOf(bytes), OPTIONS);
  const copied = await checkRemux(fileOf(bytes), OPTIONS);
  return [
    validated.ok ? "ok" : validated.reason,
    copied.action === "remux" ? "remux" : copied.reason,
  ];
}

const PASSES = ["ok", "remux"];

function refusedAs(reason: string): string[] {
  return [reason, reason];
}

describe("footage hidden by an edit list", () => {
  it.each<[string, Uint8Array]>([
    ["the first second", withEdits([1500, START + SECOND])],
    ["the last second", withEdits([1500, START])],
    ["a second in the middle", withEdits([750, START], [750, START + 1.75 * SECOND])],
    ["a second behind a pause", withEdits([750, START], [1000, EMPTY], [750, START + 26880])],
    ["everything, by an edit of length 0", withEdits([0, START])],
    ["everything, by an edit past the end", withEdits([CLIP_MS, START + 3 * SECOND])],
    ["everything, by a pause and nothing else", withEdits([CLIP_MS, EMPTY])],
    ["the start of a stream copy", fixture("trimmed.mp4")],
  ])("refuses %s", async (_name, bytes) => {
    expect(await judge(bytes)).toEqual(refusedAs("trimmed"));
  });

  it("refuses a cut that a late first picture disguises as a normal start", async () => {
    const lateFirst = withOffsets(
      withEdits([1500, START + SECOND]),
      [1, START + SECOND],
      [FRAMES - 1, START],
    );
    expect(await judge(lateFirst)).toEqual(refusedAs("trimmed"));
  });

  it("accepts the same start when every picture is that late", async () => {
    const allLate = withOffsets(withEdits([CLIP_MS, START + SECOND]), [FRAMES, START + SECOND]);
    expect(await judge(allLate)).toEqual(PASSES);
  });

  it.each<[string, Uint8Array, string[]]>([
    ["100 ms at the start", withEdits([2400, START + 1536]), PASSES],
    ["101 ms at the start", withEdits([2399, START + 1552]), refusedAs("trimmed")],
    ["100 ms at the end", withEdits([2400, START]), PASSES],
    ["101 ms at the end", withEdits([2399, START]), refusedAs("trimmed")],
  ])("holds the bound at %s", async (_name, bytes, verdict) => {
    expect(await judge(bytes)).toEqual(verdict);
  });
});

describe("footage packed into a moment", () => {
  const last = FRAMES - 1;

  it.each<[string, Uint8Array]>([
    ["73 pictures at one time", withShowTimes((index) => (index % last === 0 ? index : 1) * FRAME)],
    [
      "73 pictures a tick apart",
      withShowTimes((index) => (index === last ? index * FRAME : index)),
    ],
    ["pictures of length 0", withLengths([last, 0], [1, FRAMES * FRAME])],
    ["pictures one tick long", withLengths([last, 1], [1, FRAMES * FRAME - last])],
    ["70 pictures in the 100 ms an edit may cut", withLengths([5, 7400], [69, 20], [1, 20])],
    ["one picture 7 ms before the next", withLengths([37, FRAME], [1, 108], [1, 916], [36, FRAME])],
    ["40 pictures at 120 fps", withLengths([40, 128], [34, 950], [1, 980])],
  ])("refuses %s", async (_name, bytes) => {
    expect(await judge(bytes)).toEqual(refusedAs("frame-rate"));
  });

  it.each<[string, Uint8Array]>([
    ["uneven times with a burst at 60 fps", fixture("variable-rate.mp4")],
    ["30 pictures at 60 fps", withLengths([30, 256], [44, 682], [1, 712])],
    ["one picture 9 ms before the next", withLengths([37, FRAME], [1, 139], [1, 885], [36, FRAME])],
    ["a last picture of length 0", withLengths([last, FRAME], [1, 0])],
  ])("accepts %s", async (_name, bytes) => {
    expect(await judge(bytes)).toEqual(PASSES);
  });
});

describe("codec boxes that lie", () => {
  it.each<[string, Uint8Array]>([
    ["an empty avcC", withAvcConfig("moov-last.mp4", { edit: () => new Uint8Array() })],
    [
      "an avcC of zeros",
      withAvcConfig("moov-last.mp4", { edit: (payload) => payload.map(() => 0) }),
    ],
    [
      "an avcC of ones",
      withAvcConfig("moov-last.mp4", { edit: (payload) => payload.map(() => 255) }),
    ],
    ["a cut avcC", withAvcConfig("moov-last.mp4", { edit: (payload) => payload.subarray(0, 20) })],
    [
      "spare bytes in avcC",
      withAvcConfig("moov-last.mp4", { edit: (payload) => concat(payload, payload) }),
    ],
    [
      "another profile",
      withAvcConfig("moov-last.mp4", { edit: (avc) => changeBytes(avc, { 1: 77 }) }),
    ],
    [
      "another level",
      withAvcConfig("moov-last.mp4", { edit: (avc) => changeBytes(avc, { 3: 30 }) }),
    ],
    [
      "8-bit High over 10-bit",
      withAvcConfig("ten-bit.mp4", { edit: (avc) => changeBytes(avc, { 1: 100 }) }),
    ],
    [
      "8-bit depths",
      withAvcConfig("ten-bit.mp4", { edit: (avc) => changeBytes(avc, { 44: 248, 45: 248 }) }),
    ],
  ])("refuses %s", async (_name, bytes) => {
    expect(await judge(bytes)).toEqual(refusedAs("malformed"));
  });

  it("refuses the avcC of a video with another picture size", async () => {
    const bytes = withAvcConfig("moov-last.mp4", { edit: () => avcConfigOf("too-tall.mp4") });
    expect(await judge(bytes)).toEqual(refusedAs("pixel-shape"));
  });

  it("does not look inside the stream, so a whole 8-bit avcC over 10-bit pictures passes", async () => {
    const swapped = withAvcConfig("ten-bit.mp4", { edit: () => avcConfigOf("clean.mp4") });
    expect(await judge(padIndex(swapped, { length: 1 }))).toEqual(PASSES);
  });

  it("reads the pixel shape from the stream header when there is no pasp", async () => {
    expect(await judge(withoutPixelShape("clean.mp4"))).toEqual(PASSES);
    expect(await judge(withoutPixelShape("not-square.mp4"))).toEqual(refusedAs("pixel-shape"));
  });
});

describe("movie header length", () => {
  it.each<[number, string[]]>([
    [CLIP_MS - 1001, ["malformed", "remux"]],
    [CLIP_MS - 1000, PASSES],
    [CLIP_MS + 1000, PASSES],
    // A copy gets a new header, so a wrong one in the source does no harm.
    [CLIP_MS + 1001, ["malformed", "remux"]],
  ])("judges %i ms for a clip of 2500 ms", async (lengthMs, verdict) => {
    expect(await judge(withHeaderLength(lengthMs))).toEqual(verdict);
  });
});
