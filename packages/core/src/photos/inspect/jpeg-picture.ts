import { readU16, readU8 } from "../../video/mp4/byte-fields";
import type { HeaderReader, OffsetOptions } from "./header-reader";
import { findScanEnd, type JpegSegment, MARKER, nextSegment } from "./jpeg-segments";
import { latinText, startsWithText } from "./latin-text";

export const XMP_START = "http://ns.adobe.com/xap/1.0/\0";
export const EXTENDED_XMP_START = "http://ns.adobe.com/xmp/extension/\0";
export const MPF_START = "MPF\0";
export const ISO_HDR_START = "urn:iso:std:iso:ts:21496:-1\0";

/** A part of the file. */
export interface FileSpan {
  start: number;
  end: number;
}

/** One picture of a JPEG file, from its markers alone. */
export interface JpegPicture {
  offset: number;
  width: number;
  height: number;
  isProgressive: boolean;
  /** Text of its XMP blocks, empty when it has none. */
  xmp: string;
  /** Where the parts are of XMP that was too long for one block. */
  extendedXmp: FileSpan[];
  /** Holds the numbers of an ISO gain map, not only the note that the file has one. */
  hasIsoNumbers: boolean;
  /** Where its lists of the file's other pictures start and end. A reader takes the first that it can read. */
  pictureLists: FileSpan[];
  /** Where the data of the last scan that was read starts. */
  scanData: number;
}

type Notes = Pick<
  JpegPicture,
  "xmp" | "extendedXmp" | "hasIsoNumbers" | "pictureLists" | "scanData"
>;

interface Frame {
  width: number;
  height: number;
  components: number;
  isProgressive: boolean;
}

const MAX_SCANS = 100;
// The main picture names only a version, four bytes long.
const ISO_VERSION_BYTES = 4;

/** Reads up to the picture data, or through it when a decoder would work through many scans. */
export async function readJpegPicture(
  reader: HeaderReader,
  options: OffsetOptions,
): Promise<JpegPicture | undefined> {
  const { offset } = options;
  const notes: Notes = {
    xmp: "",
    extendedXmp: [],
    hasIsoNumbers: false,
    pictureLists: [],
    scanData: offset,
  };
  let frame: Frame | undefined;
  let scans = 0;
  let segment = await nextSegment(reader, { offset: offset + 2 });
  while (segment !== undefined) {
    let next = segment.end;
    if (segment.marker === MARKER.endOfPicture) {
      if (frame === undefined || scans === 0) return reader.fail("broken");
      return toPicture(frame, { offset, notes });
    }
    if (isMisplaced(segment)) return reader.fail("broken");
    if (isFrame(segment.marker)) {
      if (frame !== undefined) return reader.fail("broken");
      frame = await readFrame(reader, segment);
      if (frame === undefined) return undefined;
    }
    if (segment.marker === MARKER.startOfScan) {
      if (frame === undefined) return reader.fail("broken");
      scans += 1;
      if (scans > MAX_SCANS) return reader.fail("too-many-scans");
      notes.scanData = segment.end;
      const inScan = readU8(await reader.read(segment.start, 1), 0);
      const isWhole = !frame.isProgressive && scans === 1 && inScan === frame.components;
      if (isWhole) return toPicture(frame, { offset, notes });
      const budget = frame.isProgressive ? "scans" : "header";
      next = (await findScanEnd(reader, { offset: segment.end, budget })) ?? reader.size;
    }
    if (segment.marker === MARKER.app1) await noteApp1(reader, { segment, notes });
    if (segment.marker === MARKER.app2) await noteApp2(reader, { segment, notes });
    segment = await nextSegment(reader, { offset: next });
  }
  return undefined;
}

interface ToPictureOptions {
  offset: number;
  notes: Notes;
}

function toPicture(frame: Frame, options: ToPictureOptions): JpegPicture {
  const { width, height, isProgressive } = frame;
  return { offset: options.offset, width, height, isProgressive, ...options.notes };
}

/** A second start of picture, or a restart outside a scan. */
function isMisplaced(segment: JpegSegment): boolean {
  return segment.marker >= 0xd0 && segment.marker <= MARKER.startOfPicture;
}

/** Every start of frame, also those of codings no phone writes: 0xc4, 0xc8 and 0xcc are not frames. */
function isFrame(marker: number): boolean {
  const isInRange = marker >= 0xc0 && marker <= 0xcf;
  return isInRange && ![0xc4, 0xc8, 0xcc].includes(marker);
}

async function readFrame(reader: HeaderReader, segment: JpegSegment): Promise<Frame | undefined> {
  const isCommon = segment.marker <= 0xc2;
  if (!isCommon || segment.end - segment.start < 6) return reader.fail("broken");
  const bytes = await reader.read(segment.start, 6);
  const height = readU16(bytes, 1);
  const width = readU16(bytes, 3);
  if (width === 0 || height === 0) return reader.fail("broken");
  return { width, height, components: readU8(bytes, 5), isProgressive: segment.marker === 0xc2 };
}

interface NoteOptions {
  segment: JpegSegment;
  notes: Notes;
}

async function noteApp1(reader: HeaderReader, options: NoteOptions): Promise<void> {
  const { segment, notes } = options;
  const { start, end } = segment;
  const head = await reader.read(start, Math.min(end - start, EXTENDED_XMP_START.length));
  if (startsWithText(head, { text: XMP_START })) {
    const all = await reader.read(start, end - start);
    notes.xmp += latinText(all.subarray(XMP_START.length));
  }
  if (startsWithText(head, { text: EXTENDED_XMP_START })) {
    notes.extendedXmp.push({ start: start + EXTENDED_XMP_START.length, end });
  }
}

async function noteApp2(reader: HeaderReader, options: NoteOptions): Promise<void> {
  const { segment, notes } = options;
  const length = segment.end - segment.start;
  const head = await reader.read(segment.start, Math.min(length, ISO_HDR_START.length));
  if (startsWithText(head, { text: MPF_START })) {
    notes.pictureLists.push({ start: segment.start + MPF_START.length, end: segment.end });
  }
  if (startsWithText(head, { text: ISO_HDR_START })) {
    notes.hasIsoNumbers ||= length > ISO_HDR_START.length + ISO_VERSION_BYTES;
  }
}
