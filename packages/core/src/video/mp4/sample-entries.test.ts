import { describe, expect, it } from "vite-plus/test";
import type { Box } from "./child-boxes";
import { parseAudioEntry } from "./parse-audio-entry";
import { parseEsds } from "../codec/parse-aac-config";
import { parseSps } from "../codec/parse-sps";
import { parseVideoEntry } from "./parse-video-entry";
import type { TrackContext } from "./track-context";

// Real esds payload from the stereo test clip (parse-aac-config.test.ts).
const ESDS_HEX =
  "000000000380808025000100048080801740150000000001f4000001d98c0580808005119056e500068080800102";
// SPS NAL from high720.mp4 (extract.py), header byte included.
const SPS_HEX = "6764001facd9405005bb011000000300100000030320f1831960";

function hexBytes(hex: string): number[] {
  const bytes: number[] = [];
  for (let index = 0; index < hex.length; index += 2) {
    bytes.push(Number.parseInt(hex.slice(index, index + 2), 16));
  }
  return bytes;
}

function ascii(text: string): number[] {
  const codes: number[] = [];
  for (const character of text) {
    codes.push(character.charCodeAt(0));
  }
  return codes;
}

function u16(value: number): number[] {
  return [(value >>> 8) & 255, value & 255];
}

function u32(value: number): number[] {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
}

function zeros(count: number): number[] {
  return Array<number>(count).fill(0);
}

function boxBytes(boxType: string, body: number[]): number[] {
  return [...u32(8 + body.length), ...ascii(boxType), ...body];
}

function toBytes(values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

function makeBox(boxType: string, payload: number[]): Box {
  return { type: boxType, payload: toBytes(payload) };
}

function makeContext(): TrackContext {
  return { budget: { remaining: 100 }, movieTimescale: 1000, foreign: [], spare: [] };
}

// 78-byte visual sample entry header: width at 24, height at 26.
function visualHeader(width: number, height: number): number[] {
  return [...zeros(24), ...u16(width), ...u16(height), ...zeros(50)];
}

const PPS_NAL = hexBytes("68ee3c80");

interface AvcConfigOptions {
  nal: number[];
}

/** An avcC box with its header, the SPS and one PPS, and no High profile extension bytes. */
function avcConfig(spsCount: number, options: AvcConfigOptions): number[] {
  const { nal } = options;
  return [
    1,
    0x64,
    0,
    0x1f,
    0xff,
    0xe0 | spsCount,
    ...u16(nal.length),
    ...nal,
    1,
    ...u16(PPS_NAL.length),
    ...PPS_NAL,
  ];
}

const NCLX_COLOUR = boxBytes("colr", [...ascii("nclx"), ...u16(9), ...u16(1), ...u16(9), 0]);

function extras(colourBytes: number[]): number[] {
  return [
    ...boxBytes("pasp", [...u32(1), ...u32(1)]),
    ...boxBytes("fiel", [1, 0]),
    ...boxBytes("mdcv", [0]),
    ...colourBytes,
  ];
}

function videoEntry(avcBytes: number[], extraBytes: number[]): Box {
  return makeBox("avc1", [
    ...visualHeader(1280, 720),
    ...boxBytes("avcC", avcBytes),
    ...extraBytes,
  ]);
}

const SPS_NAL = hexBytes(SPS_HEX);
const EXPECTED_VIDEO = {
  entry: "avc1",
  width: 1280,
  height: 720,
  sps: parseSps(toBytes(SPS_NAL)),
  squareEntry: true,
  colour: { primaries: 9, transfer: 1, matrix: 9 },
  hdrBox: true,
  interlacedEntry: false,
};

function audioHeaderLength(version: number): number {
  if (version === 2) {
    return 64;
  }
  return version === 1 ? 44 : 28;
}

function audioEntry(version: number, children: number[]): Box {
  const header = [...zeros(8), ...u16(version), ...zeros(audioHeaderLength(version) - 10)];
  return makeBox("mp4a", [...header, ...children]);
}

const ESDS_BOX = boxBytes("esds", hexBytes(ESDS_HEX));
const EXPECTED_AAC = parseEsds(toBytes(hexBytes(ESDS_HEX)));

describe("parseVideoEntry", () => {
  it("reads a full avc1 entry", () => {
    const result = parseVideoEntry(
      videoEntry(avcConfig(1, { nal: SPS_NAL }), extras(NCLX_COLOUR)),
      makeContext(),
    );
    expect(result).toEqual(EXPECTED_VIDEO);
  });

  it("returns neutral values for a non-avc1 entry without reading children", () => {
    const result = parseVideoEntry(makeBox("hvc1", [1, 2, 3]), makeContext());
    expect(result).toEqual({
      entry: "hvc1",
      width: 0,
      height: 0,
      sps: undefined,
      squareEntry: false,
      colour: undefined,
      hdrBox: false,
      interlacedEntry: false,
    });
  });

  it("is undefined when the avc1 payload is shorter than 78 bytes", () => {
    expect(parseVideoEntry(makeBox("avc1", zeros(77)), makeContext())).toBeUndefined();
  });

  it("is undefined when avcC repeats", () => {
    const avc = boxBytes("avcC", avcConfig(1, { nal: SPS_NAL }));
    const entry = makeBox("avc1", [...visualHeader(1280, 720), ...avc, ...avc]);
    expect(parseVideoEntry(entry, makeContext())).toBeUndefined();
  });

  it("is undefined when colr repeats", () => {
    const entry = videoEntry(
      avcConfig(1, { nal: SPS_NAL }),
      extras([...NCLX_COLOUR, ...NCLX_COLOUR]),
    );
    expect(parseVideoEntry(entry, makeContext())).toBeUndefined();
  });

  it("is undefined when pasp repeats", () => {
    const pasp = boxBytes("pasp", [...u32(1), ...u32(1)]);
    const entry = videoEntry(avcConfig(1, { nal: SPS_NAL }), [...extras(NCLX_COLOUR), ...pasp]);
    expect(parseVideoEntry(entry, makeContext())).toBeUndefined();
  });

  it("keeps the entry but sets sps undefined when the SPS count is 0", () => {
    const result = parseVideoEntry(
      videoEntry(avcConfig(0, { nal: SPS_NAL }), extras(NCLX_COLOUR)),
      makeContext(),
    );
    expect(result).toEqual({ ...EXPECTED_VIDEO, sps: undefined });
  });

  it("keeps the entry but sets sps undefined when the SPS count is 2", () => {
    const result = parseVideoEntry(
      videoEntry(avcConfig(2, { nal: SPS_NAL }), extras(NCLX_COLOUR)),
      makeContext(),
    );
    expect(result).toEqual({ ...EXPECTED_VIDEO, sps: undefined });
  });

  it("sends an unknown colr type to foreign and leaves colour undefined", () => {
    const context = makeContext();
    const profColour = boxBytes("colr", [...ascii("prof"), 0, 0, 0, 0]);
    const result = parseVideoEntry(
      videoEntry(avcConfig(1, { nal: SPS_NAL }), extras(profColour)),
      context,
    );
    expect(result).toEqual({ ...EXPECTED_VIDEO, colour: undefined });
    expect(context.foreign).toEqual(["colr"]);
  });

  it("sends free to spare and an unknown child to foreign", () => {
    const context = makeContext();
    const body = extras(NCLX_COLOUR);
    const entry = videoEntry(avcConfig(1, { nal: SPS_NAL }), [
      ...body,
      ...boxBytes("free", [7, 8]),
      ...boxBytes("udta", [1]),
    ]);
    expect(parseVideoEntry(entry, context)).toEqual(EXPECTED_VIDEO);
    expect(context.spare).toEqual([toBytes([7, 8])]);
    expect(context.foreign).toEqual(["udta"]);
  });

  it("sets sps undefined when avcC version is not 1", () => {
    const badVersion = avcConfig(1, { nal: SPS_NAL });
    badVersion[0] = 2;
    const result = parseVideoEntry(videoEntry(badVersion, extras(NCLX_COLOUR)), makeContext());
    expect(result).toEqual({ ...EXPECTED_VIDEO, sps: undefined });
  });
});

describe("parseAudioEntry", () => {
  it("returns no AAC facts for a non-mp4a entry", () => {
    expect(parseAudioEntry(makeBox("alac", [1, 2]), makeContext())).toEqual({
      entry: "alac",
      aac: undefined,
      quickTimeEntry: false,
    });
  });

  it("reads a version 0 entry with esds directly", () => {
    const result = parseAudioEntry(audioEntry(0, ESDS_BOX), makeContext());
    expect(result).toEqual({ entry: "mp4a", aac: EXPECTED_AAC, quickTimeEntry: false });
  });

  it("reads a version 1 entry with esds inside wave as quick time", () => {
    const wave = boxBytes("wave", ESDS_BOX);
    const result = parseAudioEntry(audioEntry(1, wave), makeContext());
    expect(result).toEqual({ entry: "mp4a", aac: EXPECTED_AAC, quickTimeEntry: true });
  });

  it("marks a version 0 entry with a chan box as quick time", () => {
    const children = [...ESDS_BOX, ...boxBytes("chan", zeros(12))];
    expect(parseAudioEntry(audioEntry(0, children), makeContext())).toEqual({
      entry: "mp4a",
      aac: EXPECTED_AAC,
      quickTimeEntry: true,
    });
  });

  it("is undefined for an unknown version", () => {
    expect(parseAudioEntry(audioEntry(3, ESDS_BOX), makeContext())).toBeUndefined();
  });

  it("is undefined when there are two esds boxes", () => {
    const children = [...ESDS_BOX, ...boxBytes("wave", ESDS_BOX)];
    expect(parseAudioEntry(audioEntry(1, children), makeContext())).toBeUndefined();
  });

  it("is undefined when the mp4a payload is too short for its version", () => {
    expect(parseAudioEntry(makeBox("mp4a", zeros(9)), makeContext())).toBeUndefined();
    expect(
      parseAudioEntry(makeBox("mp4a", [...zeros(8), ...u16(1), ...zeros(20)]), makeContext()),
    ).toBeUndefined();
  });
});
