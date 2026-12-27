import { describe, expect, it } from "vite-plus/test";
import { inspectPhoto } from "./inspect-photo";
import { auxC, gridItem, heic, hvcC, ispe, photoItem } from "./inspect/testing-heic";
import {
  APPLE_XMP,
  countedFile,
  GOOGLE_XMP,
  ISO_NUMBERS,
  jpeg,
  jpegWithInner,
  lossyWebp,
  png,
  webp,
  webpCanvas,
} from "./inspect/testing-photo";
import { latinText } from "./inspect/latin-text";
import { isCleanConverted } from "./is-clean-converted";
import { parseOriginalFacts } from "./parse-original-facts";

const SEED = 20261227;
const ROUNDS = 6000;
const MAX_HEADER_BYTES = 4 * 1024 * 1024;
const PHOTO = { width: 640, height: 480 };
const LAYER = { width: 320, height: 240 };
const SPECIAL_BYTES = [0, 1, 0x7f, 0x80, 0xff];
/** Bytes after the damaged part, so that a wrong length has somewhere to go. */
const TAIL_BYTES = 5 * 1024 * 1024;

const layer = jpeg({ ...LAYER, extra: [GOOGLE_XMP, APPLE_XMP, ISO_NUMBERS] });
const appleLayer = [ispe(LAYER), hvcC(LAYER), auxC("urn:com:apple:photo:2020:aux:hdrgainmap")];
const BASES = [
  jpegWithInner({ ...PHOTO, extra: [GOOGLE_XMP], inner: [layer] }),
  jpeg({ ...PHOTO, progressive: true, scans: 5 }),
  png(PHOTO),
  webp(webpCanvas({ ...PHOTO, flags: 0 }), lossyWebp(PHOTO)),
  heic({
    items: [
      gridItem(1, { ...PHOTO, rows: 1, columns: 2 }),
      photoItem(2, { width: 512, height: 512 }),
      photoItem(3, { width: 512, height: 512 }),
      { id: 4, type: "hvc1", properties: appleLayer },
      { id: 5, type: "tmap", properties: [ispe(PHOTO)] },
    ],
    references: [
      { type: "dimg", from: 1, to: [2, 3] },
      { type: "auxl", from: 4, to: [1] },
      { type: "dimg", from: 5, to: [1, 4] },
    ],
  }),
];

/** Numbers from 0 up to a limit, the same on every run (mulberry32). */
function createRandom(seed: number): (limit: number) => number {
  let state = seed;
  return function next(limit) {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
  };
}

function damaged(base: Uint8Array, random: (limit: number) => number): Uint8Array {
  const bytes = base.slice();
  const changes = 1 + random(4);
  for (let count = 0; count < changes; count += 1) {
    const at = random(bytes.length);
    switch (random(4)) {
      case 0:
        bytes[at] = random(256);
        break;
      case 1:
        bytes[at] = SPECIAL_BYTES[random(SPECIAL_BYTES.length)] ?? 0;
        break;
      case 2:
        bytes.fill(0xff, at, at + 4);
        break;
      default:
        bytes.copyWithin(at, random(bytes.length), random(bytes.length));
    }
  }
  return random(4) === 0 ? bytes.slice(0, random(bytes.length) + 1) : bytes;
}

interface ReadLimitOptions {
  size: number;
}

/** Only a progressive picture may be read past 4 MB, to count its scans. */
function readLimit(bytes: Uint8Array, options: ReadLimitOptions): number {
  const isProgressive = latinText(bytes).includes("\xff\xc2");
  return MAX_HEADER_BYTES + (isProgressive ? options.size * 2 : 0);
}

describe("inspectPhoto with damaged files", () => {
  it("never rejects, stays within its limits and writes only facts that parse", async () => {
    const random = createRandom(SEED);
    const seen = new Set<string>();
    for (let round = 0; round < ROUNDS; round += 1) {
      const bytes = damaged(BASES[round % BASES.length] ?? layer, random);
      const file = countedFile(bytes);
      const result = await inspectPhoto(file.read, { size: bytes.length });
      expect(file.bytesRead()).toBeLessThanOrEqual(readLimit(bytes, { size: bytes.length }));
      if (result.ok) expect(parseOriginalFacts(result.facts)).toEqual(result.facts);
      seen.add(result.ok ? result.facts.format : result.why);
    }
    const reached = ["jpeg", "png", "webp", "heic", "other", "broken", "size-mismatch"];
    expect([...seen]).toEqual(expect.arrayContaining(reached));
  });

  it("stays within its limits when damaged lengths point far into a large file", async () => {
    const random = createRandom(SEED + 1);
    const large = new Uint8Array(TAIL_BYTES).fill(0x55);
    for (let round = 0; round < 300; round += 1) {
      const bytes = damaged(BASES[round % BASES.length] ?? layer, random);
      let total = 0;
      const read = (offset: number, length: number) => {
        total += length;
        const part = large.slice(offset, offset + length);
        if (offset < bytes.length) part.set(bytes.subarray(offset, offset + length));
        return Promise.resolve(part);
      };
      await inspectPhoto(read, { size: large.length });
      expect(total).toBeLessThanOrEqual(readLimit(bytes, { size: large.length }));
    }
  });

  it("isCleanConverted never rejects", async () => {
    const random = createRandom(SEED + 2);
    for (let round = 0; round < ROUNDS; round += 1) {
      const bytes = damaged(BASES[round % 2] ?? layer, random);
      const options = { size: bytes.length, ...PHOTO, hdr: "no" } as const;
      expect(typeof (await isCleanConverted(countedFile(bytes).read, options))).toBe("boolean");
    }
  });
});
