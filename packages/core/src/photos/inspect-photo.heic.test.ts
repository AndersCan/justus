import { describe, expect, it } from "vite-plus/test";
import { type InspectedPhoto, inspectPhoto } from "./inspect-photo";
import {
  auxC,
  box,
  clap,
  gridItem,
  heic,
  hvcC,
  ispe,
  photoItem,
  type TestItem,
} from "./inspect/testing-heic";
import { ascii, countedFile, joined, u16, u32, u8 } from "./inspect/testing-photo";
import type { HdrLayer, OriginalFacts } from "./original-facts";

const PHOTO = { width: 640, height: 480 };
const LAYER = { width: 320, height: 240 };
const TILE = { width: 512, height: 512 };
const MINUTE_MS = 60_000;
const APPLE_LAYER = "urn:com:apple:photo:2020:aux:hdrgainmap";
const MAIN = photoItem(1, PHOTO);
const TONE_MAP: TestItem = { id: 3, type: "tmap", properties: [ispe(PHOTO)] };

function inspect(bytes: Uint8Array): Promise<InspectedPhoto> {
  return inspectPhoto(countedFile(bytes).read, { size: bytes.length });
}

interface ExpectedOptions {
  hdr?: OriginalFacts["hdr"];
  hdrLayers?: HdrLayer[];
  width?: number;
  height?: number;
  maybeMotion?: boolean;
  codedPixels?: number;
}

const PHOTO_PIXELS = PHOTO.width * PHOTO.height;

function accepted(bytes: Uint8Array, options: ExpectedOptions = {}): InspectedPhoto {
  const { maybeMotion = false, codedPixels = PHOTO_PIXELS, ...facts } = options;
  const base = { v: 1, format: "heic", bytes: bytes.length, ...PHOTO, hdr: "no" } as const;
  return { ok: true, facts: { ...base, ...facts }, maybeMotion, codedPixels };
}

/** A colour profile that names a brightness curve, and nothing else. */
function profile(transfer: number): Uint8Array {
  const entry = joined(ascii("cicp"), u32(144, 12));
  const numbers = joined(ascii("cicp"), u32(0), u8(9, transfer, 0, 1));
  return joined(new Uint8Array(128), u32(1), entry, numbers);
}

async function msToInspect(bytes: Uint8Array): Promise<number> {
  const start = Date.now();
  await inspect(bytes);
  return Date.now() - start;
}

function appleLayer(id: number): TestItem {
  return { id, type: "hvc1", properties: [ispe(LAYER), hvcC(LAYER), auxC(APPLE_LAYER)] };
}

describe("inspectPhoto: HEIC", () => {
  it("reads the size of a plain photo", async () => {
    const file = heic({ items: [MAIN] });
    expect(await inspect(file)).toEqual(accepted(file));
  });

  it("reads a photo made of tiles, whose last tiles reach over the edge", async () => {
    const size = { width: 1000, height: 600 };
    const tiles = [2, 3, 4, 5].map((id) => photoItem(id, TILE));
    const file = heic({
      items: [gridItem(1, { ...size, rows: 2, columns: 2 }), ...tiles],
      references: [{ type: "dimg", from: 1, to: [2, 3, 4, 5] }],
    });
    const codedPixels = 4 * TILE.width * TILE.height;
    expect(await inspect(file)).toEqual(accepted(file, { ...size, codedPixels }));
  });

  it("names Apple's layer", async () => {
    const references = [{ type: "auxl", from: 2, to: [1] }];
    const file = heic({ items: [MAIN, appleLayer(2)], references });
    expect(await inspect(file)).toEqual(accepted(file, { hdr: "yes", hdrLayers: ["apple"] }));
  });

  it("names the ISO layer beside Apple's, as iPhones wrote it at first", async () => {
    const file = heic({
      items: [MAIN, appleLayer(2), TONE_MAP],
      references: [
        { type: "auxl", from: 2, to: [1] },
        { type: "dimg", from: 3, to: [1, 2] },
      ],
    });
    const facts = accepted(file, { hdr: "yes", hdrLayers: ["iso", "apple"] });
    expect(await inspect(file)).toEqual(facts);
  });

  it.each([
    ["Apple's name on a picture tied to nothing", [MAIN, appleLayer(2)], []],
    [
      "Apple's name on the main picture",
      [{ ...appleLayer(1), properties: [...MAIN.properties, auxC(APPLE_LAYER)] }],
      [],
    ],
    [
      "an ISO entry without a second picture",
      [MAIN, TONE_MAP],
      [{ type: "dimg", from: 3, to: [1] }],
    ],
    [
      "an ISO entry that names the photo twice",
      [MAIN, TONE_MAP],
      [{ type: "dimg", from: 3, to: [1, 1] }],
    ],
    [
      "an ISO entry that names a missing picture",
      [MAIN, TONE_MAP],
      [{ type: "dimg", from: 3, to: [1, 9] }],
    ],
  ])("does not count %s", async (_name, items, references) => {
    const file = heic({ items, references });
    expect(await inspect(file)).toEqual(accepted(file));
  });

  it("does not know whether a photo with an HDR brightness curve needs more", async () => {
    const curve = box("colr", ascii("nclx"), u16(9, 18, 9), u8(0));
    const file = heic({ items: [{ ...MAIN, properties: [...MAIN.properties, curve] }] });
    expect(await inspect(file)).toEqual(accepted(file, { hdr: "unknown" }));
  });

  it.each([
    ["HLG", profile(18), "unknown"],
    ["PQ", profile(16), "unknown"],
    ["an ordinary one", profile(1), "no"],
    ["none", profile(18).slice(0, 132), "no"],
  ] as const)("reads the brightness curve in a colour profile: %s", async (_name, icc, hdr) => {
    const colours = box("colr", ascii("prof"), icc);
    const plain = box("colr", ascii("nclx"), u16(1, 13, 6), u8(0));
    const properties = [...MAIN.properties, colours, plain];
    const file = heic({ items: [{ ...MAIN, properties }] });
    expect(await inspect(file)).toEqual(accepted(file, { hdr }));
  });

  it(
    "is quick when a file names one property four million times",
    { timeout: MINUTE_MS },
    async () => {
      const long = auxC("a".repeat(250));
      const file = heic({
        items: [{ ...MAIN, properties: [...MAIN.properties, long] }],
        repeat: { property: 3, times: 4_000_000 },
      });
      expect(await msToInspect(file)).toBeLessThan(3_000);
    },
  );

  it(
    "is quick when a file names one large grid a thousand times",
    { timeout: MINUTE_MS },
    async () => {
      const size = { width: 16, height: 16 };
      const tiles = Array.from({ length: 256 * 255 }, () => 3);
      const grid = gridItem(2, { ...LAYER, rows: 256, columns: 255 });
      const noTile: TestItem = { id: 4, type: "Exif", properties: [] };
      const file = heic({
        items: [
          MAIN,
          { ...grid, properties: [...grid.properties, auxC(APPLE_LAYER)] },
          photoItem(3, size),
          noTile,
        ],
        references: [
          { type: "dimg", from: 2, to: tiles.with(-1, 4) },
          ...Array.from({ length: 1900 }, () => ({ type: "auxl", from: 2, to: [1] })),
        ],
      });
      expect(await msToInspect(file)).toBeLessThan(400);
    },
  );

  it("reads the size after the crop, which decoders make", async () => {
    const shown = { width: 639, height: 479 };
    const file = heic({ items: [{ ...MAIN, properties: [...MAIN.properties, clap(shown)] }] });
    expect(await inspect(file)).toEqual(accepted(file, shown));
  });

  it.each([
    ["empty", { width: 0, height: 0 }],
    ["larger than the photo", { width: 641, height: 480 }],
  ])("goes by the whole photo when its crop is %s, as decoders do", async (_name, crop) => {
    const file = heic({ items: [{ ...MAIN, properties: [...MAIN.properties, clap(crop)] }] });
    expect(await inspect(file)).toEqual(accepted(file));
  });

  it.each([
    ["text", ascii('vivo{"a":1}vivo')],
    ["Samsung's list", ascii("\0\0\x30\x0aImage_UTC_DataSEFHk\0\0\0SEFT")],
    ["0xff", new Uint8Array(64).fill(255)],
    ["zeros", new Uint8Array(64)],
  ])("reads a photo with %s after its last box", async (_name, tail) => {
    const file = heic({ items: [MAIN], after: [tail] });
    expect(await inspect(file)).toEqual(accepted(file));
  });

  it("notices a film", async () => {
    const file = heic({ items: [MAIN], after: [box("mpvd", u8(1, 2, 3))] });
    expect(await inspect(file)).toEqual(accepted(file, { maybeMotion: true }));
  });

  it("stores a HEIF file with another coding as other", async () => {
    const file = heic({ items: [{ ...MAIN, type: "av01" }], brands: ["mif1", "mif1"] });
    const facts = { v: 1, format: "other", bytes: file.length, hdr: "unknown" };
    expect(await inspect(file)).toEqual({ ok: true, facts, maybeMotion: false, codedPixels: 0 });
  });

  const huge = { width: 20_000, height: 20_000 };
  const oneTileManyTimes = Array.from({ length: 256 }, () => 2);
  it.each([
    [
      "a stated size far below the coded one",
      heic({ items: [{ id: 1, type: "hvc1", properties: [ispe(PHOTO), hvcC(huge)] }] }),
      "size-mismatch",
    ],
    [
      "a layer that lies about its size",
      heic({ items: [MAIN, { id: 2, type: "hvc1", properties: [ispe(LAYER), hvcC(huge)] }] }),
      "size-mismatch",
    ],
    [
      "a grid whose own size is another",
      heic({
        items: [
          { ...gridItem(1, { ...huge, rows: 1, columns: 1 }), properties: [ispe(PHOTO)] },
          photoItem(2, TILE),
        ],
        references: [{ type: "dimg", from: 1, to: [2] }],
      }),
      "size-mismatch",
    ],
    [
      "a grid that repeats one large tile",
      heic({
        items: [
          gridItem(1, { ...PHOTO, rows: 16, columns: 16 }),
          photoItem(2, { width: 4096, height: 4096 }),
        ],
        references: [{ type: "dimg", from: 1, to: oneTileManyTimes }],
      }),
      "too-many-pixels",
    ],
    ["over 250 megapixels", heic({ items: [photoItem(1, huge)] }), "too-many-pixels"],
    [
      "a second picture larger than the photo",
      heic({ items: [MAIN, photoItem(2, { width: 641, height: 480 })] }),
      "inner-too-large",
    ],
    [
      "two sizes",
      heic({ items: [{ ...MAIN, properties: [...MAIN.properties, ispe(LAYER)] }] }),
      "broken",
    ],
    ["a sequence", heic({ items: [MAIN], brands: ["hevc", "heic"] }), "animated"],
    ["a sequence named a photo", heic({ items: [MAIN], after: [box("moov")] }), "animated"],
    ["a cut file", heic({ items: [MAIN] }).slice(0, -2), "broken"],
    [
      "over 2,000 items",
      heic({
        items: Array.from({ length: 2001 }, (_, id) => ({
          id: id + 1,
          type: "Exif",
          properties: [],
        })),
      }),
      "header-too-large",
    ],
  ])("refuses %s", async (_name, file, why) => {
    expect(await inspect(file)).toEqual({ ok: false, why });
  });
});
