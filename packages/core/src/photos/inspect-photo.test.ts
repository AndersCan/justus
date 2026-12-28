import { describe, expect, it } from "vite-plus/test";
import { type InspectedPhoto, inspectPhoto, mayOpenFromOthers } from "./inspect-photo";
import {
  APPLE_XMP,
  ascii,
  countedFile,
  extendedXmp,
  GOOGLE_XMP,
  hiddenBehindBareMarker,
  ISO_NUMBERS,
  ISO_VERSION,
  joined,
  jpeg,
  jpegWithInner,
  losslessWebp,
  lossyWebp,
  photoWithManyNames,
  png,
  pngChunk,
  segment,
  u16,
  u32,
  u8,
  webp,
  webpCanvas,
  webpChunk,
  xmp,
} from "./inspect/testing-photo";
import type { HdrLayer, OriginalFacts } from "./original-facts";
import { parseOriginalFacts } from "./parse-original-facts";

const PHOTO = { width: 64, height: 48 };
const LAYER = { width: 32, height: 24 };
const FOUR_MEGABYTES = 4 * 1024 * 1024;
const MINUTE_MS = 60_000;

function inspect(bytes: Uint8Array): Promise<InspectedPhoto> {
  return inspectPhoto(countedFile(bytes).read, { size: bytes.length });
}

type Expected = Pick<OriginalFacts, "format" | "hdr"> &
  Partial<OriginalFacts> & { maybeMotion?: boolean };

function accepted(bytes: Uint8Array, options: Expected): InspectedPhoto {
  const { maybeMotion = false, ...facts } = options;
  const codedPixels = (facts.width ?? 0) * (facts.height ?? 0);
  return { ok: true, facts: { v: 1, bytes: bytes.length, ...facts }, maybeMotion, codedPixels };
}

interface LongProgressiveOptions {
  scans: number;
  scanBytes: number;
}

/** A progressive photo of many megabytes that is made up while it is read. */
function longProgressive(options: LongProgressiveOptions) {
  const start = jpeg({ ...PHOTO, progressive: true, scans: 0 }).slice(0, -2);
  const scanHead = segment(0xda, u8(1, 1, 0, 0, 63, 0));
  const size = start.length + options.scans * options.scanBytes + 2;
  let largestRead = 0;
  let mostAtOnce = 0;
  let atOnce = 0;
  let bytesRead = 0;

  function byteAt(offset: number): number {
    if (offset < start.length) return start[offset] ?? 0;
    if (offset >= size - 2) return offset === size - 2 ? 0xff : 0xd9;
    return scanHead[(offset - start.length) % options.scanBytes] ?? 0x55;
  }

  async function read(offset: number, length: number): Promise<Uint8Array> {
    atOnce += 1;
    mostAtOnce = Math.max(mostAtOnce, atOnce);
    largestRead = Math.max(largestRead, length);
    bytesRead += length;
    await Promise.resolve();
    atOnce -= 1;
    return Uint8Array.from({ length }, (_, index) => byteAt(offset + index));
  }

  return { size, read, usage: () => ({ largestRead, mostAtOnce, bytesRead }) };
}

function googleList(items: string): string {
  return `<rdf:Seq xmlns:Item="http://ns.google.com/photos/1.0/container/item/">${items}</rdf:Seq>`;
}

describe("inspectPhoto: JPEG", () => {
  it("reads the size of a plain photo", async () => {
    const file = jpeg(PHOTO);
    expect(await inspect(file)).toEqual(accepted(file, { format: "jpeg", ...PHOTO, hdr: "no" }));
  });

  const layerCases: { extra: Uint8Array[]; layers: HdrLayer[] }[] = [
    { extra: [ISO_NUMBERS], layers: ["iso"] },
    { extra: [GOOGLE_XMP], layers: ["google"] },
    { extra: [APPLE_XMP], layers: ["apple"] },
    { extra: [GOOGLE_XMP, ISO_NUMBERS], layers: ["iso", "google"] },
  ];
  it.each(layerCases)("names the layers $layers", async ({ extra, layers }) => {
    const file = jpegWithInner({ ...PHOTO, inner: [jpeg({ ...LAYER, extra })] });
    const expected = accepted(file, {
      format: "jpeg",
      ...PHOTO,
      hdr: "yes",
      hdrLayers: layers,
    });
    expect(await inspect(file)).toEqual(expected);
  });

  it("finds a layer that only Google's list names", async () => {
    const layer = jpeg({ ...LAYER, extra: [GOOGLE_XMP] });
    const length = `Item:Length="${String(layer.length)}"`;
    const list = googleList(
      `<C:Item Item:Semantic="Primary"/><C:Item Item:Semantic="GainMap" ${length}/>`,
    );
    const file = joined(jpeg({ ...PHOTO, extra: [xmp(list)] }), layer);
    const expected = accepted(file, {
      format: "jpeg",
      ...PHOTO,
      hdr: "yes",
      hdrLayers: ["google"],
    });
    expect(await inspect(file)).toEqual(expected);
  });

  const huge = jpeg({ width: 2000, height: 2000, extra: [GOOGLE_XMP] });
  const hugeBytes = String(huge.length);

  function listedAs(gainMap: string): Uint8Array {
    const list = googleList(`<C:Item Item:Semantic="Primary"/>${gainMap}`);
    return joined(jpeg({ ...PHOTO, extra: [xmp(list)] }), huge);
  }

  function inAttributes(semantic: string): string {
    return `<C:Item Item:Semantic="${semantic}" Item:Length="${hugeBytes}"/>`;
  }

  function inElements(semantic: string): string {
    return `<C:Item><Item:Semantic>${semantic}</Item:Semantic><Item:Length>${hugeBytes}</Item:Length></C:Item>`;
  }

  function listedInExtension(gainMap: string): Uint8Array {
    const list = googleList(`<C:Item Item:Semantic="Primary"/>${gainMap}`);
    const extra = [GOOGLE_XMP, extendedXmp(list, { cuts: [40, 90] })];
    return joined(jpeg({ ...PHOTO, extra }), huge);
  }

  // In UTF-8 the second byte of "à" is A0, a space in Latin-1.
  const foreignTag = "<rdf:x\xc3\xa0b/>";

  const small = jpeg(LAYER);
  const decoy = joined(small, new Uint8Array(huge.length - small.length));
  const junkList = segment(0xe2, ascii("MPF\0junk"));
  it.each([
    ["listed in elements", listedAs(inElements("GainMap"))],
    ["listed with a character code", listedAs(inAttributes("Gain&#77;ap"))],
    ["listed with a comment in the name", listedAs(inElements("Gain<!-- -->Map"))],
    ["listed behind a tag with a letter such as à", listedAs(foreignTag + inElements("GainMap"))],
    ["listed in extended XMP", listedInExtension(inAttributes("GainMap"))],
    ["with a byte behind it", joined(listedAs(inAttributes("GainMap")), u8(0))],
    ["with a small one where it should end", joined(listedAs(inAttributes("GainMap")), decoy)],
    ["in a second picture list", jpegWithInner({ ...PHOTO, extra: [junkList], inner: [huge] })],
  ])("refuses a layer larger than the photo %s", async (_name, file) => {
    expect(await inspect(file)).toEqual({ ok: false, why: "inner-too-large" });
  });

  it("finds a layer that only a list in extended XMP names", async () => {
    const layer = jpeg({ ...LAYER, extra: [GOOGLE_XMP] });
    const length = `Item:Length="${String(layer.length)}"`;
    const list = googleList(
      `<C:Item Item:Semantic="Primary"/><C:Item Item:Semantic="GainMap" ${length}/>`,
    );
    const extra = [GOOGLE_XMP, extendedXmp(list, { cuts: [30] })];
    const file = joined(jpeg({ ...PHOTO, extra }), layer);
    expect(await inspect(file)).toMatchObject({ ok: true, facts: { hdrLayers: ["google"] } });
  });

  it.each([
    ["low byte first", (code: number) => [code & 0xff, code >> 8]],
    ["high byte first", (code: number) => [code >> 8, code & 0xff]],
  ])("refuses a list in a wide encoding, %s", async (_name, bytesOf) => {
    // The low byte of U+3C20 is a space and the high byte a "<".
    const plainList = googleList(inAttributes("GainMap"));
    const list = `\ufeff<!-- \u3c20 -->${plainList}`;
    const wide = [...list].flatMap((letter) => bytesOf(letter.charCodeAt(0)));
    const block = xmp(String.fromCharCode(...wide));
    const file = joined(jpeg({ ...PHOTO, extra: [block] }), huge);
    expect(await inspect(file)).toEqual({ ok: false, why: "broken" });
  });

  it("takes XMP that zeros fill up", async () => {
    const file = jpeg({ ...PHOTO, extra: [xmp("<a/>\0\0\0")] });
    expect(await inspect(file)).toMatchObject({ ok: true });
  });

  it("refuses extended XMP that gives words a value of its own", async () => {
    const extra = [extendedXmp('<!DOCTYPE a [<!ENTITY b "GainMap">]><a/>', { cuts: [5] })];
    expect(await inspect(jpeg({ ...PHOTO, extra }))).toEqual({ ok: false, why: "broken" });
  });

  it(
    "is quick with thousands of names for Google's list, and refuses them",
    { timeout: MINUTE_MS },
    async () => {
      const file = photoWithManyNames(PHOTO);
      const start = Date.now();
      const result = await inspect(file);
      expect(Date.now() - start).toBeLessThan(10_000);
      expect(result).toEqual({ ok: false, why: "broken" });
    },
  );

  it("refuses two names for Google's list, as readers may differ in which they take", async () => {
    const list = googleList('<a xmlns:Other="http://ns.google.com/photos/1.0/container/item/"/>');
    const file = jpeg({ ...PHOTO, extra: [xmp(list)] });
    expect(await inspect(file)).toEqual({ ok: false, why: "broken" });
  });

  it("reads XMP with 100,000 tags, and refuses more", async () => {
    function withTags(count: number): Uint8Array {
      const extra: Uint8Array[] = [];
      for (let left = count; left > 0; left -= 20_000) {
        extra.push(xmp("<a>".repeat(Math.min(left, 20_000))));
      }
      return jpeg({ ...PHOTO, extra });
    }
    const results = [await inspect(withTags(100_000)), await inspect(withTags(100_001))];
    expect(results).toMatchObject([{ ok: true }, { ok: false, why: "broken" }]);
  });

  it.each([
    ["attributes", { start: "<a ", part: "b='' ", end: "/>" }],
    ["end tags", { start: "<a>", part: "</a>", end: "" }],
    ["comments", { start: "", part: "<!---->", end: "" }],
  ])("reads XMP with 100,000 %s, and refuses more", async (_name, { start, part, end }) => {
    function photoWith(count: number): Uint8Array {
      const text = start + part.repeat(count) + end;
      const pieces = text.match(/[^]{1,60000}/g) ?? [];
      return jpeg({ ...PHOTO, extra: pieces.map(xmp) });
    }
    const results = [await inspect(photoWith(100_000)), await inspect(photoWith(100_001))];
    expect(results).toMatchObject([{ ok: true }, { ok: false, why: "broken" }]);
  });

  it("takes a whole picture in one attribute, as older Google cameras write", async () => {
    const picture = "QUJD".repeat(15_000);
    const open = `<a GImage:Data="${picture}`;
    const extra = [xmp(open), ...Array.from({ length: 48 }, () => xmp(picture)), xmp('"/>')];
    expect(await inspect(jpeg({ ...PHOTO, extra }))).toMatchObject({ ok: true });
  });

  it("reads the size a decoder draws, not one behind a marker without a length", async () => {
    const real = jpeg({ width: 320, height: 200 }).slice(2);
    const file = jpeg({ ...PHOTO, extra: [hiddenBehindBareMarker(real)] });
    expect(await inspect(file)).toEqual({ ok: false, why: "broken" });
  });

  it("counts the scans behind a marker without a length", async () => {
    const real = jpeg({ width: 320, height: 200, progressive: true, scans: 101 }).slice(2, -2);
    const file = jpeg({ ...PHOTO, extra: [hiddenBehindBareMarker(real)] });
    expect(await inspect(file)).toEqual({ ok: false, why: "broken" });
  });

  it.each([
    ["in a comment", [segment(0xfe, ascii("http://ns.adobe.com/hdr-gain-map/1.0/"))]],
    ["in the main picture", [GOOGLE_XMP, APPLE_XMP, ISO_VERSION, ISO_NUMBERS]],
  ])("does not take marker text %s for HDR", async (_name, extra) => {
    const file = jpeg({ ...PHOTO, extra });
    expect(await inspect(file)).toEqual(accepted(file, { format: "jpeg", ...PHOTO, hdr: "no" }));
  });

  it("does not take a second picture without HDR numbers for a layer", async () => {
    const file = jpegWithInner({ ...PHOTO, inner: [jpeg({ ...LAYER, extra: [ISO_VERSION] })] });
    expect(await inspect(file)).toEqual(accepted(file, { format: "jpeg", ...PHOTO, hdr: "no" }));
  });

  it("does not count a layer that was cut off", async () => {
    const layer = jpeg({ ...LAYER, extra: [GOOGLE_XMP] });
    const whole = jpegWithInner({ ...PHOTO, extra: [GOOGLE_XMP], inner: [layer] });
    const file = whole.slice(0, whole.length - layer.length);
    expect(await inspect(file)).toEqual(accepted(file, { format: "jpeg", ...PHOTO, hdr: "no" }));
  });

  it("notices a film named in XMP", async () => {
    const file = jpeg({ ...PHOTO, extra: [xmp('<a GCamera:MotionPhoto="1"/>')] });
    const facts = { format: "jpeg", ...PHOTO, hdr: "no", maybeMotion: true } as const;
    expect(await inspect(file)).toEqual(accepted(file, facts));
  });

  it("notices a film behind the listed pictures", async () => {
    const film = joined(u32(24), ascii("ftypmp42"), new Uint8Array(12));
    const file = joined(jpegWithInner({ ...PHOTO, inner: [jpeg(LAYER)] }), film);
    const facts = { format: "jpeg", ...PHOTO, hdr: "no", maybeMotion: true } as const;
    expect(await inspect(file)).toEqual(accepted(file, facts));
  });

  it("notices a film in Samsung's list", async () => {
    const list = joined(ascii("SEFH"), new Uint8Array(8), u8(0, 0, 0x30, 0x0a), new Uint8Array(8));
    const file = joined(jpeg(PHOTO), list, u8(list.length, 0, 0, 0), ascii("SEFT"));
    const facts = { format: "jpeg", ...PHOTO, hdr: "no", maybeMotion: true } as const;
    expect(await inspect(file)).toEqual(accepted(file, facts));
  });

  it("accepts a progressive photo with 100 scans", async () => {
    const file = jpeg({ ...PHOTO, progressive: true, scans: 100 });
    expect(await inspect(file)).toEqual(accepted(file, { format: "jpeg", ...PHOTO, hdr: "no" }));
  });

  const frame = segment(0xc0, joined(u8(8), u16(48, 64), u8(1, 1, 0x11, 0)));
  const manyScans = { ...LAYER, progressive: true, scans: 101 };
  it.each([
    ["101 scans", jpeg({ ...PHOTO, progressive: true, scans: 101 }), "too-many-scans"],
    [
      "101 scans in a layer",
      jpegWithInner({ ...PHOTO, inner: [jpeg(manyScans)] }),
      "too-many-scans",
    ],
    [
      "progressive over 50 megapixels",
      jpeg({ width: 10_000, height: 5001, progressive: true }),
      "progressive-too-large",
    ],
    ["over 250 megapixels", jpeg({ width: 20_000, height: 20_000 }), "too-many-pixels"],
    ["a side over 30,000", jpeg({ width: 30_001, height: 10 }), "side-too-long"],
    [
      "a layer larger than the photo",
      jpegWithInner({ ...PHOTO, inner: [jpeg({ width: 65, height: 48 })] }),
      "inner-too-large",
    ],
    ["two sizes", jpeg({ ...PHOTO, extra: [frame] }), "broken"],
    ["no height", jpeg({ width: 64, height: 0 }), "broken"],
    ["a cut header", jpeg(PHOTO).slice(0, 9), "broken"],
    ["a cut progressive photo", jpeg({ ...PHOTO, progressive: true }).slice(0, -2), "broken"],
    [
      "over 2,000 parts",
      jpeg({ ...PHOTO, extra: Array.from({ length: 2000 }, () => segment(0xfe, u8())) }),
      "header-too-large",
    ],
  ])("refuses %s", async (_name, file, why) => {
    expect(await inspect(file)).toEqual({ ok: false, why });
  });

  it.each([
    ["accepts 10 scans", { scans: 10, scanBytes: 2_000_003 }, undefined],
    ["accepts 100 scans", { scans: 100, scanBytes: 300_007 }, undefined],
    ["refuses 101 scans", { scans: 200, scanBytes: 300_007 }, "too-many-scans"],
  ] as const)(
    "%s far past 4 MB, one piece at a time",
    async (_name, options, why) => {
      const file = longProgressive(options);
      const result = await inspectPhoto(file.read, { size: file.size });
      const facts = { v: 1, format: "jpeg", bytes: file.size, ...PHOTO, hdr: "no" };
      const expected =
        why === undefined
          ? { ok: true, facts, maybeMotion: false, codedPixels: 64 * 48 }
          : { ok: false, why };
      expect(result).toEqual(expected);
      const { largestRead, mostAtOnce, bytesRead } = file.usage();
      expect({ largestRead, mostAtOnce }).toEqual({ largestRead: 256 * 1024, mostAtOnce: 1 });
      const scansRead = Math.min(options.scans, 101);
      expect(bytesRead).toBeLessThan(scansRead * (options.scanBytes + 1100) + 256 * 1024);
    },
    MINUTE_MS,
  );

  it("refuses a large progressive photo that is cut off", async () => {
    const file = longProgressive({ scans: 10, scanBytes: 2_000_003 });
    const result = await inspectPhoto(file.read, { size: file.size - 2 });
    expect(result).toEqual({ ok: false, why: "broken" });
  });

  it("keeps to 4 MB in a photo that is not progressive", async () => {
    // Three colours in the frame but one in the scan: more scans have to follow.
    const start = jpeg(PHOTO).slice(0, -2);
    start[start.indexOf(0xc0) + 8] = 3;
    const bytes = joined(start, new Uint8Array(5 * 1024 * 1024));
    const file = countedFile(bytes);
    const result = await inspectPhoto(file.read, { size: bytes.length });
    expect(result).toEqual({ ok: false, why: "header-too-large" });
    expect(file.bytesRead()).toBeLessThanOrEqual(FOUR_MEGABYTES);
  });

  it("is quick with a list of parts that never ends", async () => {
    const open = xmp("<a:Item ".repeat(8000));
    const file = jpeg({ ...PHOTO, extra: Array.from({ length: 50 }, () => open) });
    expect(await inspect(file)).toEqual(accepted(file, { format: "jpeg", ...PHOTO, hdr: "no" }));
  });

  it("does not read the picture data of an ordinary photo", async () => {
    const bytes = joined(jpeg(PHOTO), new Uint8Array(100_000));
    const file = countedFile(bytes);
    await inspectPhoto(file.read, { size: bytes.length });
    expect(file.bytesRead()).toBeLessThanOrEqual(4096);
  });
});

describe("inspectPhoto: PNG and WebP", () => {
  it.each([
    ["png", png(PHOTO)],
    ["webp", webp(lossyWebp(PHOTO))],
    ["webp", webp(losslessWebp(PHOTO))],
    ["webp", webp(webpCanvas({ ...PHOTO, flags: 0 }), webpChunk("ICCP", u8(1)), lossyWebp(PHOTO))],
  ] as const)("reads the size of a %s file %#", async (format, file) => {
    expect(await inspect(file)).toEqual(accepted(file, { format, ...PHOTO, hdr: "no" }));
  });

  it("counts the pixels of a PNG with 16 bits for each colour twice, but keeps one up to the same size", async () => {
    const size = { width: 14_000, height: 14_000 };
    const deep = await inspect(png({ ...size, depth: 16 }));
    expect(deep).toMatchObject({ ok: true, facts: size, codedPixels: 2 * 14_000 * 14_000 });
    expect(await inspect(png(size))).toMatchObject({ ok: true, codedPixels: 14_000 * 14_000 });
  });

  it("does not know whether a PNG with an HDR brightness curve needs more", async () => {
    const file = png({ ...PHOTO, extra: [pngChunk("cICP", u8(9, 16, 0, 1))] });
    expect(await inspect(file)).toEqual(
      accepted(file, { format: "png", ...PHOTO, hdr: "unknown" }),
    );
  });

  it.each([
    ["an animated PNG", png({ ...PHOTO, extra: [pngChunk("acTL", u32(2, 0))] }), "animated"],
    ["an animated WebP", webp(webpCanvas({ ...PHOTO, flags: 2 })), "animated"],
    [
      "an animated WebP without the flag",
      webp(webpCanvas({ ...PHOTO, flags: 0 }), webpChunk("ANIM", u32(0, 0))),
      "animated",
    ],
    [
      "a WebP that lies about its size",
      webp(webpCanvas({ ...PHOTO, flags: 0 }), lossyWebp({ width: 16_000, height: 16_000 })),
      "size-mismatch",
    ],
    ["a PNG over 250 megapixels", png({ width: 20_000, height: 20_000 }), "too-many-pixels"],
    [
      "a PNG with a layer larger than the photo",
      png({ ...PHOTO, extra: [pngChunk("gdAT", png({ width: 65, height: 48 }))] }),
      "inner-too-large",
    ],
    ["a PNG without a size", png({ width: 0, height: 48 }), "broken"],
  ])("refuses %s", async (_name, file, why) => {
    expect(await inspect(file)).toEqual({ ok: false, why });
  });
});

describe("inspectPhoto: files", () => {
  it.each([
    ["TIFF or DNG", ascii("II*\0")],
    ["GIF", ascii("GIF89a")],
    ["HTML", ascii("<!doctype html>")],
    ["AVIF", joined(u32(24), ascii("ftypavif\0\0\0\0avifmif1"))],
    ["AVIF that names HEIC first", joined(u32(24), ascii("ftypheic\0\0\0\0avifmif1"))],
    ["a film", joined(u32(16), ascii("ftypmp42\0\0\0\0"))],
    ["one byte", u8(1)],
  ])("stores %s as other, for nobody else to open", async (_name, file) => {
    const result = await inspect(file);
    expect(result).toEqual(accepted(file, { format: "other", hdr: "unknown" }));
    expect(mayOpenFromOthers(result)).toBe(false);
  });

  it.each([
    { kind: "PNG", side: 8_000, isOpened: true, make: png },
    { kind: "PNG", side: 8_001, isOpened: false, make: png },
    {
      kind: "WebP",
      side: 8_001,
      isOpened: false,
      make: (size: typeof PHOTO) => webp(lossyWebp(size)),
    },
    {
      kind: "PNG with 16 bits for each colour",
      side: 5_600,
      isOpened: true,
      make: (size: typeof PHOTO) => png({ ...size, depth: 16 }),
    },
    {
      kind: "PNG with 16 bits for each colour",
      side: 5_700,
      isOpened: false,
      make: (size: typeof PHOTO) => png({ ...size, depth: 16 }),
    },
    { kind: "JPEG", side: 14_000, isOpened: true, make: jpeg },
  ])("keeps a $kind of $side x $side; opened by others: $isOpened", async (row) => {
    const photo = await inspect(row.make({ width: row.side, height: row.side }));
    expect(photo.ok).toBe(true);
    expect(mayOpenFromOthers(photo)).toBe(row.isOpened);
  });

  it("lets others open a good photo, not a refused one", async () => {
    const results = [await inspect(jpeg(PHOTO)), await inspect(jpeg({ width: 1, height: 0 }))];
    expect(results.map(mayOpenFromOthers)).toEqual([true, false]);
  });

  it("writes facts that parseOriginalFacts accepts", async () => {
    const layer = jpeg({ ...LAYER, extra: [ISO_NUMBERS] });
    const files = [jpegWithInner({ ...PHOTO, inner: [layer] }), png(PHOTO), ascii("GIF89a")];
    for (const file of files) {
      const result = await inspect(file);
      const facts = result.ok ? result.facts : undefined;
      expect(parseOriginalFacts(facts)).toEqual(facts);
    }
  });

  it("refuses a file over 100 MB without reading it", async () => {
    const file = countedFile(jpeg(PHOTO));
    const result = await inspectPhoto(file.read, { size: 100 * 1024 * 1024 + 1 });
    expect(result).toEqual({ ok: false, why: "file-too-large" });
    expect(file.bytesRead()).toBe(0);
  });

  it("refuses an empty file", async () => {
    expect(await inspect(u8())).toEqual({ ok: false, why: "broken" });
  });

  it("tells a failed read from a damaged photo", async () => {
    function failing(): Promise<Uint8Array> {
      return Promise.reject(new Error("gone"));
    }
    function short(): Promise<Uint8Array> {
      return Promise.resolve(u8(0xff));
    }
    const results = [
      await inspectPhoto(failing, { size: 500 }),
      await inspectPhoto(short, { size: 500 }),
    ];
    const refused = { ok: false, why: "unreadable" };
    expect(results).toEqual([refused, refused]);
  });
});
