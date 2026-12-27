import { describe, expect, it } from "vite-plus/test";
import { latinText } from "./inspect/latin-text";
import {
  APPLE_XMP,
  ascii,
  countedFile,
  exif,
  GOOGLE_XMP,
  GPS_EXIF,
  ISO_NUMBERS,
  ISO_VERSION,
  joined,
  jpeg,
  jpegWithInner,
  png,
  segment,
  u8,
  xmp,
  xmpWith,
} from "./inspect/testing-photo";
import { isCleanConverted, type IsCleanConvertedOptions } from "./is-clean-converted";

const PHOTO = { width: 64, height: 48 };
const LAYER = { width: 32, height: 24 };
const ORIENTATION = exif(0x0112);
const ICC = segment(0xe2, ascii("ICC_PROFILE\0data"));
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
    ["XMP with a comment", xmp('<a xmlns:x="adobe:ns:meta/"><!-- 55.3 N --></a>')],
    ["XMP in a wide encoding", xmp('<a xmlns:x="adobe:ns:meta/">\0</a>')],
    ["a comment", segment(0xfe, ascii("Pixel 9"))],
    ["Photoshop data", segment(0xed, ascii("Photoshop 3.0\0"))],
    ["damaged Exif", segment(0xe1, ascii("Exif\0\0MM"))],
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

  it("is false when the file cannot be read", async () => {
    function failing(): Promise<Uint8Array> {
      return Promise.reject(new Error("gone"));
    }
    expect(await isCleanConverted(failing, { size: 500, ...PHOTO, hdr: "no" })).toBe(false);
  });
});
