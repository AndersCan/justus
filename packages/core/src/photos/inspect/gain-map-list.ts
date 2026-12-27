import { readXmpTags, type XmpTag } from "./xmp-tags";

const ITEM_WORDS = "http://ns.google.com/photos/1.0/container/item/";

/** Where a gain map can be. Google's list gives lengths only, and readers count them from either side. */
export interface GainMapPlace {
  /** Bytes between the end of the main picture and the gain map. */
  afterMain: number;
  /** Bytes from the start of the gain map to the end of the file. */
  beforeEnd: number;
}

interface Part {
  isGainMap: boolean;
  length: number;
  padding: number;
}

/**
 * The gain maps in Google's list in XMP. The first part of a list is the main picture. undefined for a block that
 * no camera or editor writes: far too many tags, two names for the words of the list, or another encoding than UTF-8.
 */
export function findGainMaps(xmp: string): GainMapPlace[] | undefined {
  // Zeros at the end only fill up the block. Between letters they are a wide encoding, where a letter can hold a "<".
  if (/\0[^\0]/.test(xmp)) return undefined;
  const { tags, isTooLong } = readXmpTags(xmp);
  if (isTooLong) return undefined;
  const prefixes = new Set<string>();
  for (const { attributes } of tags) {
    for (const [name, value] of attributes) {
      if (value === ITEM_WORDS && name.startsWith("xmlns:")) prefixes.add(name.slice(6));
    }
  }
  if (prefixes.size > 1) return undefined;
  const [prefix] = prefixes;
  return prefix === undefined ? [] : placesIn(readParts(tags, { prefix }));
}

function placesIn(parts: Part[]): GainMapPlace[] {
  const [main, ...others] = parts;
  let afterMain = main?.padding ?? 0;
  let beforeEnd = others.reduce((total, part) => total + part.length, 0);
  const places: GainMapPlace[] = [];
  for (const { isGainMap, length } of others) {
    if (isGainMap) places.push({ afterMain, beforeEnd });
    afterMain += length;
    beforeEnd -= length;
  }
  return places;
}

interface ReadPartsOptions {
  prefix: string;
}

/** Each value stands in an attribute or in a tag of its own. */
function readParts(tags: XmpTag[], options: ReadPartsOptions): Part[] {
  const found: Map<string, string>[] = [];
  let values = new Map<string, string>();
  for (const { name, attributes, text } of tags) {
    if (/:(?:Item|li)$/.test(name)) {
      values = new Map();
      found.push(values);
    }
    for (const [key, value] of [...attributes, [name, text] as const]) {
      if (!values.has(key)) values.set(key, value);
    }
  }
  const { prefix } = options;
  const parts: Part[] = [];
  for (const each of found) {
    const semantic = each.get(`${prefix}:Semantic`);
    if (semantic === undefined) continue;
    parts.push({
      isGainMap: semantic === "GainMap",
      length: wholeNumber(each.get(`${prefix}:Length`)),
      padding: wholeNumber(each.get(`${prefix}:Padding`)),
    });
  }
  return parts;
}

function wholeNumber(text = ""): number {
  return Number(/^[ \t\r\n]*(\d{1,10})/.exec(text)?.[1] ?? 0);
}
