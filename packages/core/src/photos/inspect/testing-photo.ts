import type { ReadBytes } from "../../video/mp4/read-exactly";
import { EXTENDED_XMP_START, ISO_HDR_START, MPF_START, XMP_START } from "./jpeg-picture";

/** Small photo files built in code, for the tests of this folder. */

export interface Size {
  width: number;
  height: number;
}

export function joined(...parts: Uint8Array[]): Uint8Array {
  const bytes: number[] = [];
  for (const part of parts) for (const byte of part) bytes.push(byte);
  return Uint8Array.from(bytes);
}

export function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

export function u8(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

export function u16(...values: number[]): Uint8Array {
  return Uint8Array.from(values.flatMap((value) => [value >> 8, value & 255]));
}

export function u32(...values: number[]): Uint8Array {
  return joined(...values.map((value) => u16(Math.floor(value / 65536), value % 65536)));
}

export interface CountedFile {
  read: ReadBytes;
  bytesRead(): number;
}

export function countedFile(bytes: Uint8Array): CountedFile {
  let total = 0;
  function read(offset: number, length: number): Promise<Uint8Array> {
    total += length;
    return Promise.resolve(bytes.slice(offset, offset + length));
  }
  return { read, bytesRead: () => total };
}

export function segment(marker: number, body: Uint8Array): Uint8Array {
  return joined(u8(0xff, marker), u16(body.length + 2), body);
}

export interface JpegOptions extends Size {
  /** Segments before the picture. */
  extra?: Uint8Array[];
  progressive?: boolean;
  scans?: number;
}

const END_OF_PICTURE = u8(0xff, 0xd9);

export function jpeg(options: JpegOptions): Uint8Array {
  const { width, height, extra = [], scans = 1 } = options;
  const frame = joined(u8(8), u16(height, width), u8(1, 1, 0x11, 0));
  // A stuffed 0xff and a restart marker: neither ends the scan.
  const scan = joined(segment(0xda, u8(1, 1, 0, 0, 63, 0)), u8(0x55, 0xff, 0, 0xff, 0xd0, 0x55));
  const frameMarker = options.progressive ? 0xc2 : 0xc0;
  const all = Array.from({ length: scans }, () => scan);
  return joined(
    u8(0xff, 0xd8),
    ...extra,
    segment(frameMarker, frame),
    joined(...all),
    END_OF_PICTURE,
  );
}

export function xmp(text: string): Uint8Array {
  return segment(0xe1, ascii(XMP_START + text));
}

export interface ExtendedXmpOptions {
  /** Where each part ends. */
  cuts?: number[];
}

/** One block of XMP in several segments, the last part first. */
export function extendedXmp(text: string, options: ExtendedXmpOptions = {}): Uint8Array {
  const ends = [...(options.cuts ?? []), text.length];
  const parts: Uint8Array[] = [];
  let start = 0;
  for (const end of ends) {
    const head = joined(ascii(EXTENDED_XMP_START + "A1".repeat(16)), u32(text.length, start));
    parts.unshift(segment(0xe1, joined(head, ascii(text.slice(start, end)))));
    start = end;
  }
  return joined(...parts);
}

/** Under a megabyte: 6,500 names for the address of Google's list, then 160,000 tags. */
export function photoWithManyNames(size: Size): Uint8Array {
  const extra: Uint8Array[] = [];
  for (let part = 0; part < 8; part += 1) {
    let names = "";
    for (let at = 0; at < 810; at += 1) {
      names += ` xmlns:p${part}x${at}="http://ns.google.com/photos/1.0/container/item/"`;
    }
    extra.push(xmp(`<a${names}>`));
  }
  for (let part = 0; part < 8; part += 1) extra.push(xmp("<a>".repeat(20_000)));
  return jpeg({ ...size, extra });
}

export function xmpWith(namespace: string): Uint8Array {
  return xmp(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><b:a xmlns:b="${namespace}"/></x:xmpmeta>`);
}

export const GOOGLE_XMP = xmpWith("http://ns.adobe.com/hdr-gain-map/1.0/");
export const APPLE_XMP = xmpWith("http://ns.apple.com/HDRGainMap/1.0/");
export const ISO_VERSION = segment(0xe2, joined(ascii(ISO_HDR_START), u32(0)));
export const ISO_NUMBERS = segment(0xe2, joined(ascii(ISO_HDR_START), new Uint8Array(61)));

/** An Exif block with one tag. */
export function exif(tag: number): Uint8Array {
  const tiff = joined(ascii("MM"), u16(42), u32(8), u16(1), u16(tag, 4), u32(1, 1), u32(0));
  return segment(0xe1, joined(ascii("Exif\0\0"), tiff));
}

export const GPS_EXIF = exif(0x8825);

/** A marker without a length that decoders skip. Behind it stands what looks like its length, and a cover for `hidden`. */
export function hiddenBehindBareMarker(hidden: Uint8Array): Uint8Array {
  return joined(u8(0xff, 0x01), u16(hidden.length + 2), hidden);
}

export interface JpegFileOptions extends JpegOptions {
  inner: Uint8Array[];
}

/** A JPEG that lists the pictures behind it, as phones write HDR photos. */
export function jpegWithInner(options: JpegFileOptions): Uint8Array {
  const { inner, extra = [] } = options;
  const listBytes = MPF_START.length + 4 + 26 + 16 * (inner.length + 1);
  const total = jpeg({ ...options, extra: [...extra, new Uint8Array(listBytes)] }).length;
  let before = 2;
  for (const part of extra) before += part.length;
  const base = before + 4 + MPF_START.length;
  const entries = [u32(0x030000, total, 0, 0)];
  let offset = total - base;
  for (const picture of inner) {
    entries.push(u32(0, picture.length, offset, 0));
    offset += picture.length;
  }
  const head = joined(ascii("MM"), u16(42), u32(8), u16(1), u16(0xb002, 7));
  const list = joined(head, u32(16 * entries.length, 26), u32(0), ...entries);
  const mpf = segment(0xe2, joined(ascii(MPF_START), list));
  return joined(jpeg({ ...options, extra: [...extra, mpf] }), ...inner);
}

export function pngChunk(type: string, body: Uint8Array): Uint8Array {
  return joined(u32(body.length), ascii(type), body, u32(0));
}

export interface PngOptions extends Size {
  /** Bits for each colour. */
  depth?: number;
  extra?: Uint8Array[];
}

export function png(options: PngOptions): Uint8Array {
  const header = joined(u32(options.width, options.height), u8(options.depth ?? 8, 2, 0, 0, 0));
  return joined(
    u8(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    pngChunk("IHDR", header),
    ...(options.extra ?? []),
    pngChunk("IDAT", u8(1, 2, 3)),
    pngChunk("IEND", u8()),
  );
}

export function webpChunk(type: string, body: Uint8Array): Uint8Array {
  const length = u8(body.length & 255, body.length >> 8, 0, 0);
  return joined(ascii(type), length, body, new Uint8Array(body.length % 2));
}

export function webp(...chunks: Uint8Array[]): Uint8Array {
  return joined(ascii("RIFF"), u32(0), ascii("WEBP"), ...chunks);
}

export function lossyWebp(size: Size): Uint8Array {
  const { width, height } = size;
  const sides = u8(width & 255, width >> 8, height & 255, height >> 8);
  return webpChunk("VP8 ", joined(u8(0, 0, 0, 0x9d, 1, 0x2a), sides, u8(0)));
}

export function losslessWebp(size: Size): Uint8Array {
  const bits = size.width - 1 + (size.height - 1) * 2 ** 14;
  const [first = 0, second = 0, third = 0, fourth = 0] = u32(bits);
  return webpChunk("VP8L", u8(0x2f, fourth, third, second, first, 0, 0, 0, 0, 0));
}

export interface WebpCanvas extends Size {
  flags: number;
}

export function webpCanvas(options: WebpCanvas): Uint8Array {
  const width = options.width - 1;
  const height = options.height - 1;
  const sides = u8(width & 255, width >> 8, 0, height & 255, height >> 8, 0);
  return webpChunk("VP8X", joined(u8(options.flags, 0, 0, 0), sides));
}
