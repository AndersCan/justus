/**
 * When a photo was taken, read from its EXIF block (JPEG `APP1` or PNG
 * `eXIf`). Pure and bounded: only the first `MAX_SCAN` bytes are looked at,
 * and any malformed structure yields `undefined` rather than throwing.
 *
 * The result is the camera's wall-clock time as `YYYY-MM-DDTHH:MM:SS`, with
 * `±HH:MM` appended when the camera recorded its UTC offset. Without an offset
 * the time is deliberately left zone-less: "taken at 15:30" stays 15:30.
 */

const MAX_SCAN = 256 * 1024;

const TAG_ORIENTATION = 0x0112;
const TAG_EXIF_IFD = 0x8769;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_DATETIME_DIGITIZED = 0x9004;
const TAG_OFFSET_TIME_ORIGINAL = 0x9011;

/** `YYYY-MM-DDTHH:MM:SS` with an optional `±HH:MM` offset. */
export const TAKEN_AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2})?$/;

export function readTakenAt(bytes: Uint8Array): string | undefined {
  try {
    const tiff = findTiff(bytes.subarray(0, MAX_SCAN));
    return tiff ? takenAtFromTiff(tiff) : undefined;
  } catch {
    return undefined;
  }
}

interface WithTakenAtOptions {
  takenAt: string;
}

/**
 * A re-encoded JPEG with `takenAt` as its only EXIF, as `readTakenAt` reads it back. An encoder's own EXIF block
 * (Apple's writes one: orientation, colour space, size) makes room for it; every other byte stays.
 * Returns `jpeg` itself when the date is not a valid `takenAt`, the file is no JPEG or a broken one, its EXIF has a
 * date already or cannot be read, or that EXIF turns the picture.
 */
export function withTakenAt(jpeg: Uint8Array, options: WithTakenAtOptions): Uint8Array {
  const { takenAt } = options;
  if (!TAKEN_AT_RE.test(takenAt) || takenAt.startsWith("0000")) return jpeg;
  const segments = jpegSegments(jpeg);
  if (segments === undefined) return jpeg;
  const old = segments.filter((segment) => segment.tiff !== undefined);
  if (old.some(({ tiff }) => tiff === undefined || !isReplaceable(tiff))) return jpeg;

  const day = takenAt.slice(0, 10).replaceAll("-", ":");
  const clock = takenAt.slice(11, 19);
  const tags: Array<[number, string]> = [[TAG_DATETIME_ORIGINAL, `${day} ${clock}\0`]];
  const zone = takenAt.slice(19);
  if (zone) tags.push([TAG_OFFSET_TIME_ORIGINAL, `${zone}\0`]);

  // TIFF: header (8) | IFD0 with one pointer to the Exif IFD (18) | Exif IFD | values.
  const exifAt = 26;
  let at = exifAt + 2 + tags.length * 12 + 4;
  const tiff = new Uint8Array(at + tags.reduce((n, [, value]) => n + value.length, 0));
  const view = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49, 42, 0]); // "II", little-endian, 42
  view.setUint32(4, 8, true);
  view.setUint16(8, 1, true);
  view.setUint16(10, TAG_EXIF_IFD, true);
  view.setUint16(12, 4, true); // LONG
  view.setUint32(14, 1, true);
  view.setUint32(18, exifAt, true);
  view.setUint16(exifAt, tags.length, true);
  for (const [index, [tag, value]] of tags.entries()) {
    const entryAt = exifAt + 2 + index * 12;
    view.setUint16(entryAt, tag, true);
    view.setUint16(entryAt + 2, 2, true); // ASCII
    view.setUint32(entryAt + 4, value.length, true);
    view.setUint32(entryAt + 8, at, true);
    for (let j = 0; j < value.length; j++) tiff[at + j] = value.charCodeAt(j);
    at += value.length;
  }

  const payload = 2 + 6 + tiff.length; // the length field counts itself
  const app1 = new Uint8Array(2 + payload);
  app1.set([0xff, 0xe1, payload >> 8, payload & 0xff]);
  app1.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4); // "Exif\0\0"
  app1.set(tiff, 10);

  const first = segments.at(0);
  const isJfif = first?.marker === 0xe0;
  const parts = [jpeg.subarray(0, isJfif ? first.end : 2), app1];
  let from = isJfif ? first.end : 2;
  for (const { start, end } of old) {
    parts.push(jpeg.subarray(from, start));
    from = end;
  }
  parts.push(jpeg.subarray(from));
  return joinBytes(parts);
}

/** One segment before the picture data, from its marker to the byte after it. */
interface JpegSegment {
  marker: number;
  start: number;
  end: number;
  /** Set on an EXIF block. */
  tiff: Uint8Array | undefined;
}

/** What stands before the picture data; undefined when it is no JPEG, or a length in it cannot be right. */
function jpegSegments(b: Uint8Array): JpegSegment[] | undefined {
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  const segments: JpegSegment[] = [];
  let start = 2;
  while (b[start] === 0xff && b[start + 1] !== 0xda) {
    const length = (b[start + 2] << 8) | b[start + 3];
    const end = start + 2 + length;
    if (length < 2 || end > b.length) return undefined;
    const marker = b[start + 1];
    const isExif = marker === 0xe1 && ascii(b, start + 4, 6) === "Exif\0\0";
    segments.push({ marker, start, end, tiff: isExif ? b.subarray(start + 10, end) : undefined });
    start = end;
  }
  return b[start] === 0xff ? segments : undefined;
}

/** Whether nothing is lost with this EXIF: it has no date, and does not turn the picture. */
function isReplaceable(tiff: Uint8Array): boolean {
  try {
    const order = ascii(tiff, 0, 2);
    if (order !== "II" && order !== "MM") return false;
    if (takenAtFromTiff(tiff) !== undefined) return false;
    const little = order === "II";
    const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    if (view.getUint16(2, little) !== 42) return false;
    const ifd0 = view.getUint32(4, little);
    const count = view.getUint16(ifd0, little);
    for (let index = 0; index < count; index++) {
      const entry = ifd0 + 2 + index * 12;
      const isOrientation = view.getUint16(entry, little) === TAG_ORIENTATION;
      if (isOrientation && view.getUint16(entry + 8, little) !== 1) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function joinBytes(parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return joined;
}

/** The raw TIFF structure inside a JPEG's Exif APP1 segment or a PNG eXIf chunk. */
function findTiff(b: Uint8Array): Uint8Array | undefined {
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const marker = b[i + 1];
      if (marker === 0xda || marker === 0xd9) return undefined; // image data: no EXIF
      const len = (b[i + 2] << 8) | b[i + 3];
      const start = i + 4;
      if (
        marker === 0xe1 &&
        ascii(b, start, 4) === "Exif" &&
        b[start + 4] === 0 &&
        b[start + 5] === 0
      ) {
        return b.subarray(start + 6, i + 2 + len);
      }
      i += 2 + len;
    }
    return undefined;
  }
  if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG") {
    let i = 8;
    while (i + 8 <= b.length) {
      const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
      const type = ascii(b, i + 4, 4);
      if (type === "eXIf") return b.subarray(i + 8, i + 8 + len);
      if (type === "IDAT" || type === "IEND") return undefined;
      i += 12 + len;
    }
  }
  return undefined;
}

function takenAtFromTiff(t: Uint8Array): string | undefined {
  const order = ascii(t, 0, 2);
  if (order !== "II" && order !== "MM") return undefined;
  const view = new DataView(t.buffer, t.byteOffset, t.byteLength);
  const little = order === "II";
  const u16 = (o: number) => view.getUint16(o, little);
  const u32 = (o: number) => view.getUint32(o, little);
  if (u16(2) !== 42) return undefined;

  /** tag → value offset (or inline value for LONG) for one IFD. */
  const readIfd = (offset: number) => {
    const entries = new Map<number, { type: number; count: number; at: number }>();
    const n = u16(offset);
    for (let k = 0; k < n; k++) {
      const e = offset + 2 + k * 12;
      entries.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
    }
    return entries;
  };
  const text = (entry: { type: number; count: number; at: number } | undefined) => {
    if (!entry || entry.type !== 2) return undefined; // ASCII
    const at = entry.count > 4 ? u32(entry.at) : entry.at;
    const raw = ascii(t, at, entry.count);
    const nul = raw.indexOf("\0");
    return nul === -1 ? raw : raw.slice(0, nul);
  };

  const ifd0 = readIfd(u32(4));
  const exifPointer = ifd0.get(TAG_EXIF_IFD);
  if (!exifPointer) return undefined;
  const exif = readIfd(u32(exifPointer.at));
  const when = text(exif.get(TAG_DATETIME_ORIGINAL)) ?? text(exif.get(TAG_DATETIME_DIGITIZED));
  const m = when && /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(when);
  if (!m || m[1] === "0000") return undefined;
  const offset = text(exif.get(TAG_OFFSET_TIME_ORIGINAL));
  const zone = offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : "";
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${zone}`;
}

function ascii(b: Uint8Array, start: number, len: number): string {
  let s = "";
  for (let i = start; i < start + len && i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}
