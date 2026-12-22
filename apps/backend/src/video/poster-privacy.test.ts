import { describe, expect, it } from "vite-plus/test";
import { hasPrivateMetadata } from "./poster-privacy.ts";

const GPS_POINTER = 0x8825;
const COLOR_SPACE = 0xa001;
const DATE_TAKEN = 0x9003;
const EXIF_POINTER = 0x8769;
const ORIENTATION = 0x0112;

interface TiffTags {
  main: number[];
  exif?: number[];
}

/** Little-endian Exif bytes with these tags. */
function exifWith(tags: TiffTags): Buffer {
  const exifAt = 8 + 2 + tags.main.length * 12 + 4;
  const listOf = (list: number[]) => {
    const bytes = Buffer.alloc(2 + list.length * 12 + 4);
    bytes.writeUInt16LE(list.length, 0);
    list.forEach((tag, index) => {
      bytes.writeUInt16LE(tag, 2 + index * 12);
      bytes.writeUInt32LE(tag === EXIF_POINTER ? exifAt : 1, 2 + index * 12 + 8);
    });
    return bytes;
  };
  const header = Buffer.from("49492a0008000000", "hex");
  return Buffer.concat([
    Buffer.from("Exif\0\0"),
    header,
    listOf(tags.main),
    listOf(tags.exif ?? []),
  ]);
}

interface JpegOptions {
  app1?: Buffer;
}

function jpegWith(options: JpegOptions = {}): Buffer {
  const segment = (marker: number, body: Buffer) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(body.length + 2, 2);
    return Buffer.concat([head, body]);
  };
  return Buffer.concat([
    Buffer.from("ffd8", "hex"),
    segment(0xe0, Buffer.from("JFIF\0")),
    ...(options.app1 ? [segment(0xe1, options.app1)] : []),
    segment(0xda, Buffer.from([1])),
    Buffer.from("ffd9", "hex"),
  ]);
}

describe("hasPrivateMetadata", () => {
  it("lets a poster through that says only how to draw it", () => {
    const drawing = exifWith({ main: [ORIENTATION, EXIF_POINTER], exif: [COLOR_SPACE] });
    expect(hasPrivateMetadata(jpegWith())).toBe(false);
    expect(hasPrivateMetadata(jpegWith({ app1: drawing }))).toBe(false);
  });

  it.each([
    ["a place", exifWith({ main: [ORIENTATION, GPS_POINTER] })],
    ["a time", exifWith({ main: [EXIF_POINTER], exif: [COLOR_SPACE, DATE_TAKEN] })],
    ["XMP", Buffer.from("http://ns.adobe.com/xap/1.0/\0<x/>")],
    ["Exif that ends too early", exifWith({ main: [ORIENTATION] }).subarray(0, 15)],
  ])("finds %s", (_, app1) => {
    expect(hasPrivateMetadata(jpegWith({ app1 }))).toBe(true);
  });
});
