import { describe, expect, it } from "vite-plus/test";
import { latinText } from "./inspect/latin-text";
import {
  APPLE_XMP,
  ascii,
  countedFile,
  exif,
  GOOGLE_XMP,
  GPS_EXIF,
  hiddenBehindBareMarker,
  ISO_NUMBERS,
  ISO_VERSION,
  joined,
  jpeg,
  jpegWithInner,
  photoWithManyNames,
  png,
  segment,
  u16,
  u32,
  u8,
  xmp,
  xmpWith,
} from "./inspect/testing-photo";
import { isCleanConverted, type IsCleanConvertedOptions } from "./is-clean-converted";

const PHOTO = { width: 64, height: 48 };
const LAYER = { width: 32, height: 24 };
const ORIENTATION = exif(0x0112);
const ICC = segment(0xe2, ascii("ICC_PROFILE\0data"));
const JFIF = joined(ascii("JFIF\0"), u8(1, 1, 0, 0, 1, 0, 1, 0, 0));
const LONG_TAG = joined(
  ascii("MM"),
  u16(42),
  u32(8),
  u16(1),
  u16(0x9000, 7),
  u32(20, 26),
  u32(0),
  new Uint8Array(20),
);
const LEFTOVER_EXIF = joined(u16(ORIENTATION.length + 2), ORIENTATION.slice(4), new Uint8Array(4));
const HDR_JPEG = jpegWithInner({
  ...PHOTO,
  extra: [ORIENTATION, GOOGLE_XMP, ICC, ISO_VERSION],
  inner: [jpeg({ ...LAYER, extra: [GOOGLE_XMP, ISO_NUMBERS] })],
});

function check(
  bytes: Uint8Array,
  options: Partial<IsCleanConvertedOptions> = {},
): Promise<boolean> {
  const asked = { size: bytes.length, ...PHOTO, hdr: "no" as const, ...options };
  return isCleanConverted(countedFile(bytes).read, asked);
}

function withInMain(extra: Uint8Array): Uint8Array {
  return jpeg({ ...PHOTO, extra: [extra] });
}

function withInLayer(extra: Uint8Array): Uint8Array {
  const inner = [jpeg({ ...LAYER, extra: [ISO_NUMBERS, extra] })];
  return jpegWithInner({ ...PHOTO, inner });
}

/** Clean, and a tenth of the attributes that are read at most. */
const MANY_ATTRIBUTES = xmp(
  ['<x:a xmlns:x="adobe:ns:meta/" ', "x:b='' ".repeat(9_000), "/>"].join(""),
);

describe("isCleanConverted", () => {
  it("accepts an HDR photo with nothing but drawing and HDR data", async () => {
    expect(await check(HDR_JPEG, { hdr: "yes" })).toBe(true);
  });

  it("accepts the size of the original before it was turned upright", async () => {
    expect(await check(jpeg(PHOTO), { width: 48, height: 64 })).toBe(true);
  });

  it("accepts a progressive photo", async () => {
    expect(await check(jpeg({ ...PHOTO, progressive: true, scans: 3 }))).toBe(true);
  });

  it("asks for a layer only when the original has one", async () => {
    const plain = jpeg(PHOTO);
    const results = [
      await check(plain, { hdr: "yes" }),
      await check(plain, { hdr: "unknown" }),
      await check(plain, { hdr: "no" }),
    ];
    expect(results).toEqual([false, true, true]);
  });

  it.each([
    ["a place", GPS_EXIF],
    ["a camera", exif(0x0110)],
    ["a time", exif(0x9003)],
    ["XMP with other words", xmpWith("http://ns.adobe.com/exif/1.0/")],
    ["XMP with a comment", xmp('<x:a xmlns:x="adobe:ns:meta/"><!-- 55.3 N --></x:a>')],
    ["XMP in a wide encoding", xmp('<x:a xmlns:x="adobe:ns:meta/">\0</x:a>')],
    ["a comment", segment(0xfe, ascii("Pixel 9"))],
    ["Photoshop data", segment(0xed, ascii("Photoshop 3.0\0"))],
    ["damaged Exif", segment(0xe1, ascii("Exif\0\0MM"))],
    ["a place behind a marker without a length", hiddenBehindBareMarker(GPS_EXIF)],
    ["a marker that drawing does not need", segment(0xdc, ascii("59.9N 10.7E"))],
    ["text behind the JFIF numbers", segment(0xe0, joined(JFIF, ascii("59.9N 10.7E")))],
    ["Exif with bytes no tag points at", joined(u8(0xff, 0xe1), LEFTOVER_EXIF)],
    ["a long text in a drawing tag", segment(0xe1, joined(ascii("Exif\0\0"), LONG_TAG))],
    [
      "XMP words nobody declared",
      xmp('<x:a xmlns:x="adobe:ns:meta/" exif:GPSLatitude="59,54.0N"/>'),
    ],
    [
      "a place behind more attributes than are read",
      joined(
        ...Array.from({ length: 12 }, () => MANY_ATTRIBUTES),
        xmp('<x:a xmlns:x="adobe:ns:meta/" exif:GPSLatitude="59,54.0N"/>'),
      ),
    ],
    ["an XML instruction", xmp('<?place 59.9N?><x:a xmlns:x="adobe:ns:meta/"/>')],
  ])("refuses %s in the photo and in its layer", async (_name, extra) => {
    const results = [await check(withInMain(extra)), await check(withInLayer(extra))];
    expect(results).toEqual([false, false]);
  });

  it("accepts Apple's HDR words", async () => {
    expect(await check(withInLayer(APPLE_XMP), { hdr: "yes" })).toBe(true);
  });

  it("refuses a place between two scans", async () => {
    const whole = jpeg({ ...PHOTO, progressive: true });
    const end = whole.length - 2;
    const file = joined(whole.slice(0, end), GPS_EXIF, whole.slice(end));
    expect(await check(file)).toBe(false);
  });

  it("refuses a place in a picture that no list names", async () => {
    expect(await check(joined(jpeg(PHOTO), jpeg({ ...LAYER, extra: [GPS_EXIF] })))).toBe(false);
  });

  it("accepts the JFIF numbers, resolution and packet marks that encoders write", async () => {
    const entry = joined(u16(0x011a, 5), u32(1, 26));
    const tiff = joined(ascii("MM"), u16(42), u32(8), u16(1), entry, u32(0), u32(72, 1));
    const resolution = segment(0xe1, joined(ascii("Exif\0\0"), tiff));
    const packet = xmp('<?xpacket begin=""?><x:a xmlns:x="adobe:ns:meta/" x:xmptk="XMP 5.1"/>');
    const extra = [segment(0xe0, JFIF), resolution, packet];
    expect(await check(jpeg({ ...PHOTO, extra }))).toBe(true);
  });

  it("refuses a clean picture that no list names: a decoder may know a list this does not", async () => {
    expect(await check(joined(jpeg(PHOTO), jpeg(LAYER)))).toBe(false);
  });

  it("refuses a listed picture hidden inside another segment", async () => {
    const hidden = jpeg({ ...LAYER, extra: [GPS_EXIF] });
    const cover = joined(ascii("ICC_PROFILE\0"), hidden);
    const layer = jpeg({ ...LAYER, extra: [segment(0xe2, cover)] });
    const file = jpegWithInner({ ...PHOTO, inner: [layer] });
    const isCleanBefore = await check(file);
    // The low byte of where the second picture starts: 57 bytes into the list segment.
    const lowByte = latinText(file).indexOf("MPF\0") + 57;
    const moved = file.with(lowByte, (file[lowByte] ?? 0) + 6 + "ICC_PROFILE\0".length);
    expect([isCleanBefore, await check(moved)]).toEqual([true, false]);
  });

  it.each([
    ["bytes after the photo", joined(jpeg(PHOTO), u8(1))],
    ["another size", jpeg({ width: 65, height: 48 })],
    ["another format", png(PHOTO)],
    ["a cut photo", jpeg(PHOTO).slice(0, -1)],
  ])("refuses %s", async (_name, file) => {
    expect(await check(file)).toBe(false);
  });

  it(
    "is quick with thousands of names for Google's list, and refuses them",
    { timeout: 60_000 },
    async () => {
      const file = photoWithManyNames(PHOTO);
      const start = Date.now();
      expect(await check(file)).toBe(false);
      expect(Date.now() - start).toBeLessThan(10_000);
    },
  );

  it("refuses an Exif list named twice: one named thousands of times fills the memory", async () => {
    const pointer = joined(u16(0x8769, 4), u32(1, 38));
    const nested = joined(u16(1), u16(0x9101, 7), u32(4, 0), u32(0));
    function withPointers(second: Uint8Array): Uint8Array {
      const tiff = joined(ascii("MM"), u16(42), u32(8), u16(2), pointer, second, u32(0), nested);
      return withInMain(segment(0xe1, joined(ascii("Exif\0\0"), tiff)));
    }
    const upright = joined(u16(0x0112, 3), u32(1, 1));
    const results = [await check(withPointers(upright)), await check(withPointers(pointer))];
    expect(results).toEqual([true, false]);
  });

  it("is false when the file cannot be read", async () => {
    function failing(): Promise<Uint8Array> {
      return Promise.reject(new Error("gone"));
    }
    expect(await isCleanConverted(failing, { size: 500, ...PHOTO, hdr: "no" })).toBe(false);
  });
});
