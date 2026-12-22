import { describe, expect, it } from "vite-plus/test";
import { parseEsds } from "./parse-aac-config";

// Real esds payloads from the stereo and mono test clips (AAC-LC, 48 kHz, no SBR).
const STEREO_ESDS_HEX =
  "000000000380808025000100048080801740150000000001f4000001d98c0580808005119056e500068080800102";
const MONO_ESDS_HEX =
  "000000000380808025000100048080801740150000000001f4000001f0d80580808005118856e500068080800102";

// Hand-built payloads. Each wraps one AudioSpecificConfig in the same descriptor layout.
const OBJECT_TYPE_5_HEX =
  "000000000380808023000100048080801540150000000001f4000001d98c0580808003299190068080800102";
const OBJECT_TYPE_29_HEX =
  "000000000380808022000100048080801440150000000001f4000001d98c0580808002e988068080800102";
const SBR_SYNC_FLAG_ONE_HEX =
  "000000000380808025000100048080801740150000000001f4000001d98c0580808005119056e580068080800102";
const SBR_SYNC_FLAG_ZERO_HEX =
  "000000000380808025000100048080801740150000000001f4000001d98c0580808005119056e500068080800102";
const CHANNEL_CONFIG_ZERO_HEX =
  "000000000380808022000100048080801440150000000001f4000001d98c05808080021180068080800102";
const ESCAPE_SAMPLE_RATE_HEX =
  "000000000380808025000100048080801740150000000001f4000001d98c058080800517802b1110068080800102";
const RESERVED_RATE_13_HEX =
  "000000000380808022000100048080801440150000000001f4000001d98c05808080021690068080800102";
const RESERVED_RATE_14_HEX =
  "000000000380808022000100048080801440150000000001f4000001d98c05808080021710068080800102";
const DECODER_CONFIG_LENGTH_PAST_PARENT_HEX =
  "000000000380808025000100048080803040150000000001f4000001d98c0580808005119056e500068080800102";
const MP3_OBJECT_TYPE_HEX =
  "00000000038080802500010004808080176b150000000001f4000001d98c0580808005119056e500068080800102";

const FIXTURE_HEXES = [
  STEREO_ESDS_HEX,
  MONO_ESDS_HEX,
  OBJECT_TYPE_5_HEX,
  OBJECT_TYPE_29_HEX,
  SBR_SYNC_FLAG_ONE_HEX,
  SBR_SYNC_FLAG_ZERO_HEX,
  CHANNEL_CONFIG_ZERO_HEX,
  ESCAPE_SAMPLE_RATE_HEX,
];

const MUTATIONS_PER_FIXTURE = 2000;
const SEED = 20260622;

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

describe("parseEsds", () => {
  it("reads the real stereo esds", () => {
    expect(parseEsds(hexToBytes(STEREO_ESDS_HEX))).toStrictEqual({
      objectType: 2,
      channels: 2,
      sampleRate: 48000,
      spectralReplication: false,
    });
  });

  it("reads the real mono esds", () => {
    expect(parseEsds(hexToBytes(MONO_ESDS_HEX))).toStrictEqual({
      objectType: 2,
      channels: 1,
      sampleRate: 48000,
      spectralReplication: false,
    });
  });

  it("marks object type 5 as spectral replication", () => {
    expect(parseEsds(hexToBytes(OBJECT_TYPE_5_HEX))).toStrictEqual({
      objectType: 5,
      channels: 2,
      sampleRate: 48000,
      spectralReplication: true,
    });
  });

  it("marks object type 29 as spectral replication", () => {
    expect(parseEsds(hexToBytes(OBJECT_TYPE_29_HEX))).toStrictEqual({
      objectType: 29,
      channels: 1,
      sampleRate: 48000,
      spectralReplication: true,
    });
  });

  it("reads the sbr flag 1 of the 0x2b7 sync extension", () => {
    expect(parseEsds(hexToBytes(SBR_SYNC_FLAG_ONE_HEX))).toStrictEqual({
      objectType: 2,
      channels: 2,
      sampleRate: 48000,
      spectralReplication: true,
    });
  });

  it("reads the sbr flag 0 of the 0x2b7 sync extension as no spectral replication", () => {
    expect(parseEsds(hexToBytes(SBR_SYNC_FLAG_ZERO_HEX))).toStrictEqual({
      objectType: 2,
      channels: 2,
      sampleRate: 48000,
      spectralReplication: false,
    });
  });

  it("maps channel configuration 0 to 0 channels", () => {
    expect(parseEsds(hexToBytes(CHANNEL_CONFIG_ZERO_HEX))).toStrictEqual({
      objectType: 2,
      channels: 0,
      sampleRate: 48000,
      spectralReplication: false,
    });
  });

  it("reads an explicit 24-bit sample rate after escape rate index 15", () => {
    expect(parseEsds(hexToBytes(ESCAPE_SAMPLE_RATE_HEX))).toStrictEqual({
      objectType: 2,
      channels: 2,
      sampleRate: 22050,
      spectralReplication: false,
    });
  });

  it("gives undefined for reserved rate indexes 13 and 14", () => {
    expect(parseEsds(hexToBytes(RESERVED_RATE_13_HEX))).toBeUndefined();
    expect(parseEsds(hexToBytes(RESERVED_RATE_14_HEX))).toBeUndefined();
  });

  it("gives undefined when a descriptor length runs past its parent", () => {
    expect(parseEsds(hexToBytes(DECODER_CONFIG_LENGTH_PAST_PARENT_HEX))).toBeUndefined();
  });

  it("gives undefined for an objectTypeIndication other than 0x40", () => {
    expect(parseEsds(hexToBytes(MP3_OBJECT_TYPE_HEX))).toBeUndefined();
  });

  it("gives undefined for every truncated prefix", () => {
    for (const hex of FIXTURE_HEXES) {
      const bytes = hexToBytes(hex);
      for (let length = 0; length < bytes.length; length += 1) {
        expect(parseEsds(bytes.subarray(0, length))).toBeUndefined();
      }
    }
  });

  it("never throws on seeded single-byte changes", () => {
    const random = createRandom(SEED);
    for (const hex of FIXTURE_HEXES) {
      const original = hexToBytes(hex);
      for (let round = 0; round < MUTATIONS_PER_FIXTURE; round += 1) {
        const mutated = Uint8Array.from(original);
        const index = Math.floor(random() * mutated.length);
        mutated[index] = Math.floor(random() * 256);
        expect(() => parseEsds(mutated)).not.toThrow();
      }
    }
  });
});
