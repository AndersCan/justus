import { readFourcc, readU16, readU32, readU8 } from "../../video/mp4/byte-fields";
import { type Box, type BoxBudget, childBoxes } from "../../video/mp4/child-boxes";
import { type ItemPlace, readItemPlaces } from "./heic-places";
import { type CodedSize, readHevcSize } from "./hevc-size";
import { isHdrTransfer } from "./inspect-png";
import { latinText } from "./latin-text";
import { readProfileTransfer } from "./profile-transfer";

/** One item of a HEIF file with what its properties say. */
export interface HeicItem {
  type: string;
  /** What the file says its size is. */
  stated?: CodedSize;
  /** What is left of the picture after its crop. */
  cropped?: CodedSize;
  /** What the decoder will find. Only for HEVC pictures. */
  coded?: CodedSize;
  /** What an auxiliary picture is for. */
  purpose?: string;
  /** Its brightness curve is one of HDR, by its numbers or its colour profile. */
  hasHdrCurve?: boolean;
}

export interface HeicReference {
  type: string;
  from: number;
  to: number[];
}

export interface HeicItems {
  primary: number;
  items: Map<number, HeicItem>;
  references: HeicReference[];
  places: Map<number, ItemPlace>;
  /** Item data kept inside the header. */
  inlineData: Uint8Array;
}

const MAX_PURPOSE_BYTES = 256;

/** Reads the boxes of a HEIF meta box (ISO 23008-12). undefined when they are damaged or doubled. */
export function readHeicItems(meta: Uint8Array, budget: BoxBudget): HeicItems | undefined {
  const boxes = childBoxes(meta, { budget });
  const pitm = onlyBox(boxes, { type: "pitm" });
  const iinf = onlyBox(boxes, { type: "iinf" });
  const iprp = childBoxes(onlyBox(boxes, { type: "iprp" }) ?? new Uint8Array(0), { budget });
  const ipco = onlyBox(iprp, { type: "ipco" });
  if (boxes === undefined || iprp === undefined) return undefined;
  const isComplete = pitm !== undefined && iinf !== undefined && ipco !== undefined;
  if (!isComplete) return undefined;
  const items = readItemTypes(iinf, budget);
  const properties = childBoxes(ipco, { budget })?.map(readProperty);
  if (items === undefined || properties === undefined) return undefined;
  for (const box of iprp) {
    if (box.type !== "ipma") continue;
    if (!assignProperties(box.payload, { items, properties })) return undefined;
  }
  const isUnique = ["iref", "iloc", "idat"].every((type) => countOf(boxes, { type }) <= 1);
  if (!isUnique) return undefined;
  const references = readReferences(onlyBox(boxes, { type: "iref" }), budget);
  const places = readItemPlaces(onlyBox(boxes, { type: "iloc" }) ?? new Uint8Array(0));
  if (references === undefined || places === undefined) return undefined;
  const primary = readU8(pitm, 0) === 0 ? readU16(pitm, 4) : readU32(pitm, 4);
  const inlineData = onlyBox(boxes, { type: "idat" }) ?? new Uint8Array(0);
  return { primary, items, references, places, inlineData };
}

interface BoxTypeOptions {
  type: string;
}

function countOf(boxes: Box[], options: BoxTypeOptions): number {
  return boxes.filter((box) => box.type === options.type).length;
}

/** The one box of a type. With two, readers may differ in which they take: that counts as none. */
function onlyBox(boxes: Box[] | undefined, options: BoxTypeOptions): Uint8Array | undefined {
  const matches = (boxes ?? []).filter((box) => box.type === options.type);
  return matches.length === 1 ? matches[0]?.payload : undefined;
}

function readItemTypes(iinf: Uint8Array, budget: BoxBudget): Map<number, HeicItem> | undefined {
  const start = readU8(iinf, 0) === 0 ? 6 : 8;
  const entries = childBoxes(iinf.subarray(start), { budget });
  if (entries === undefined) return undefined;
  const items = new Map<number, HeicItem>();
  for (const { payload } of entries) {
    const isWide = readU8(payload, 0) === 3;
    const id = isWide ? readU32(payload, 4) : readU16(payload, 4);
    if (items.has(id)) return undefined;
    items.set(id, { type: readFourcc(payload, isWide ? 10 : 8) });
  }
  return items;
}

/** What one box in ipco says. */
type Property =
  | { type: "stated" | "cropped"; size: CodedSize }
  | { type: "coded"; size: CodedSize | undefined }
  | { type: "purpose"; purpose: string }
  | { type: "curve"; isHdr: boolean }
  | { type: "other" };

/** Each box is read once here: millions of entries may share one. */
function readProperty(box: Box): Property {
  const { type, payload } = box;
  switch (type) {
    case "ispe":
      return {
        type: "stated",
        size: { width: readU32(payload, 4), height: readU32(payload, 8) },
      };
    case "hvcC":
      return { type: "coded", size: readHevcSize(payload) };
    case "clap":
      return { type: "cropped", size: readCrop(payload) };
    case "auxC": {
      const text = latinText(payload.subarray(4, 4 + MAX_PURPOSE_BYTES));
      return { type: "purpose", purpose: text.split("\0", 1)[0] ?? "" };
    }
    case "colr":
      return { type: "curve", isHdr: isHdrTransfer(readTransfer(payload) ?? 0) };
    default:
      return { type: "other" };
  }
}

/** The number of the brightness curve (ITU-T H.273) in a colr box. */
function readTransfer(colr: Uint8Array): number | undefined {
  const kind = readFourcc(colr, 0);
  if (kind === "nclx") return readU16(colr, 6);
  const isProfile = kind === "prof" || kind === "rICC";
  return isProfile ? readProfileTransfer(colr.subarray(4)) : undefined;
}

interface AssignPropertiesOptions {
  items: Map<number, HeicItem>;
  properties: Property[];
}

/** Gives each item the properties the ipma box lists for it. False when the list is damaged. */
function assignProperties(ipma: Uint8Array, options: AssignPropertiesOptions): boolean {
  const { items, properties } = options;
  const hasWideIds = readU8(ipma, 0) >= 1;
  const hasWideIndexes = (readU8(ipma, 3) & 1) === 1;
  let cursor = 8;
  for (let left = readU32(ipma, 4); left > 0; left -= 1) {
    const item = items.get(hasWideIds ? readU32(ipma, cursor) : readU16(ipma, cursor));
    cursor += hasWideIds ? 4 : 2;
    const count = readU8(ipma, cursor);
    cursor += 1;
    const end = cursor + count * (hasWideIndexes ? 2 : 1);
    if (end > ipma.length) return false;
    for (; cursor < end; cursor += hasWideIndexes ? 2 : 1) {
      const index = hasWideIndexes ? readU16(ipma, cursor) & 0x7fff : readU8(ipma, cursor) & 0x7f;
      const property = properties[index - 1];
      if (item === undefined || property === undefined) continue;
      if (!applyProperty(item, property)) return false;
    }
  }
  return true;
}

/** False when the item has two sizes, or one that cannot be read. */
function applyProperty(item: HeicItem, property: Property): boolean {
  switch (property.type) {
    case "stated":
    case "cropped":
    case "coded": {
      const { type, size } = property;
      if (item[type] !== undefined || size === undefined) return false;
      item[type] = size;
      return true;
    }
    case "purpose":
      item.purpose = property.purpose;
      return true;
    case "curve":
      // A photo may name its colours twice, once for readers that know no profiles.
      item.hasHdrCurve ||= property.isHdr;
      return true;
    case "other":
      return true;
  }
}

/** The size in a clean aperture box: two fractions. Where the part is does not matter here. */
function readCrop(clap: Uint8Array): CodedSize {
  const width = Math.round(readU32(clap, 0) / readU32(clap, 4));
  const height = Math.round(readU32(clap, 8) / readU32(clap, 12));
  return { width, height };
}

function readReferences(
  iref: Uint8Array | undefined,
  budget: BoxBudget,
): HeicReference[] | undefined {
  if (iref === undefined) return [];
  const isWide = readU8(iref, 0) !== 0;
  const idBytes = isWide ? 4 : 2;
  const boxes = childBoxes(iref.subarray(4), { budget });
  if (boxes === undefined) return undefined;
  const references: HeicReference[] = [];
  for (const { type, payload } of boxes) {
    const readId = isWide ? readU32 : readU16;
    const start = idBytes + 2;
    const end = start + readU16(payload, idBytes) * idBytes;
    if (end > payload.length) return undefined;
    const targets: number[] = [];
    for (let at = start; at < end; at += idBytes) targets.push(readId(payload, at));
    references.push({ type, from: readId(payload, 0), to: targets });
  }
  return references;
}
