/** One start tag of an XMP block and the text behind it. */
export interface XmpTag {
  name: string;
  /** By name, with their values as a reader sees them. */
  attributes: Map<string, string>;
  /** Up to the next start or end tag. */
  text: string;
}

export interface XmpTags {
  tags: XmpTag[];
  /** False when the block is damaged, or holds a comment or another part that is neither a tag nor text. */
  isPlain: boolean;
  /** Has more tags, attributes or other parts than any camera or editor writes: they were not all read. */
  isTooLong: boolean;
}

/**
 * Lightroom writes thousands for a photo with many brush strokes. The length of the text has no limit of its own:
 * older Google cameras put whole pictures in one attribute, and that is read quickly.
 */
const MAX_TAGS = 100_000;
const MAX_ATTRIBUTES = 100_000;
/** End tags, comments and the like. */
const MAX_OTHER_PARTS = 100_000;
// XML knows these four spaces only. `\s` also takes a byte of a letter such as "à" for one.
const TAG_NAME = /<(\/?)([^ \t\r\n<>/=]+)/y;
const ATTRIBUTE = /[ \t\r\n]*([^ \t\r\n<>/=]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/y;
const TAG_END = /[ \t\r\n]*\/?>/y;
/** Parts whose words are no tags, and how they end. */
const SPECIAL_PARTS = [
  { start: "<!--", end: "-->", isText: false },
  { start: "<![CDATA[", end: "]]>", isText: true },
  { start: "<?", end: "?>", isText: false },
];
/** Marks around the whole block, as editors write them. */
const PACKET_MARK = "<?xpacket ";

/** Reads tags as a decoder does, up to the first damage: from there on a decoder reads nothing either. */
export function readXmpTags(xmp: string): XmpTags {
  // Without the zero bytes a wide encoding reads like a narrow one.
  const source = xmp.replaceAll("\0", "");
  const tags: XmpTag[] = [];
  let isPlain = source === xmp;
  let current: XmpTag | undefined;
  let cursor = 0;
  let attributesLeft = MAX_ATTRIBUTES;
  let otherPartsLeft = MAX_OTHER_PARTS;

  function addText(text: string): void {
    if (current !== undefined) current.text += text;
  }

  while (cursor < source.length) {
    const start = source.indexOf("<", cursor);
    addText(withoutReferences(source.slice(cursor, start === -1 ? undefined : start)));
    if (start === -1) return { tags, isPlain, isTooLong: false };
    const special = SPECIAL_PARTS.find((part) => source.startsWith(part.start, start));
    if (special !== undefined) {
      if (otherPartsLeft === 0) return { tags, isPlain: false, isTooLong: true };
      otherPartsLeft -= 1;
      const from = start + special.start.length;
      const end = source.indexOf(special.end, from);
      if (end === -1) return { tags, isPlain: false, isTooLong: false };
      isPlain &&= source.startsWith(PACKET_MARK, start);
      if (special.isText) addText(source.slice(from, end));
      cursor = end + special.end.length;
      continue;
    }
    const read = readTag(source, { start, maxAttributes: attributesLeft });
    if (read === undefined) return { tags, isPlain: false, isTooLong: false };
    if (read === "tooLong") return { tags, isPlain: false, isTooLong: true };
    current = read.tag;
    const hasRoom = current === undefined ? otherPartsLeft > 0 : tags.length < MAX_TAGS;
    if (!hasRoom) return { tags, isPlain: false, isTooLong: true };
    if (current === undefined) otherPartsLeft -= 1;
    else tags.push(current);
    attributesLeft -= read.attributeCount;
    cursor = read.end;
  }
  return { tags, isPlain, isTooLong: false };
}

interface ReadTagOptions {
  start: number;
  maxAttributes: number;
}

interface ReadTag {
  /** Undefined for an end tag. */
  tag?: XmpTag;
  /** Counts a name that stands there twice as two. */
  attributeCount: number;
  end: number;
}

function readTag(source: string, options: ReadTagOptions): ReadTag | "tooLong" | undefined {
  TAG_NAME.lastIndex = options.start;
  const [opening, slash, name] = TAG_NAME.exec(source) ?? [];
  if (opening === undefined || name === undefined) return undefined;
  const attributes = new Map<string, string>();
  let attributeCount = 0;
  let cursor = options.start + opening.length;
  ATTRIBUTE.lastIndex = cursor;
  for (let found = ATTRIBUTE.exec(source); found !== null; found = ATTRIBUTE.exec(source)) {
    if (attributeCount === options.maxAttributes) return "tooLong";
    attributeCount += 1;
    const [, key = "", double, single] = found;
    attributes.set(key, withoutReferences(double ?? single ?? ""));
    cursor = ATTRIBUTE.lastIndex;
  }
  TAG_END.lastIndex = cursor;
  if (!TAG_END.test(source)) return undefined;
  const end = TAG_END.lastIndex;
  if (slash !== "") return { attributeCount, end };
  return { tag: { name, attributes, text: "" }, attributeCount, end };
}

/** Text with its character codes (`&#77;`) as characters. */
function withoutReferences(text: string): string {
  return text.replace(
    /&#(?:x([\da-f]{1,6})|(\d{1,7}));/gi,
    (whole, hex?: string, decimal?: string) => {
      const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}
