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
}

const TAG_NAME = /<(\/?)([^\s<>/=]+)/y;
const ATTRIBUTE = /\s*([^\s<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const TAG_END = /\s*\/?>/y;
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

  function addText(text: string): void {
    if (current !== undefined) current.text += text;
  }

  while (cursor < source.length) {
    const start = source.indexOf("<", cursor);
    addText(withoutReferences(source.slice(cursor, start === -1 ? undefined : start)));
    if (start === -1) return { tags, isPlain };
    const special = SPECIAL_PARTS.find((part) => source.startsWith(part.start, start));
    if (special !== undefined) {
      const from = start + special.start.length;
      const end = source.indexOf(special.end, from);
      if (end === -1) return { tags, isPlain: false };
      isPlain &&= source.startsWith(PACKET_MARK, start);
      if (special.isText) addText(source.slice(from, end));
      cursor = end + special.end.length;
      continue;
    }
    const read = readTag(source, { start });
    if (read === undefined) return { tags, isPlain: false };
    current = read.tag;
    if (current !== undefined) tags.push(current);
    cursor = read.end;
  }
  return { tags, isPlain };
}

interface ReadTagOptions {
  start: number;
}

interface ReadTag {
  /** Undefined for an end tag. */
  tag?: XmpTag;
  end: number;
}

function readTag(source: string, options: ReadTagOptions): ReadTag | undefined {
  TAG_NAME.lastIndex = options.start;
  const [opening, slash, name] = TAG_NAME.exec(source) ?? [];
  if (opening === undefined || name === undefined) return undefined;
  const attributes = new Map<string, string>();
  let cursor = options.start + opening.length;
  ATTRIBUTE.lastIndex = cursor;
  for (let found = ATTRIBUTE.exec(source); found !== null; found = ATTRIBUTE.exec(source)) {
    const [, key = "", double, single] = found;
    attributes.set(key, withoutReferences(double ?? single ?? ""));
    cursor = ATTRIBUTE.lastIndex;
  }
  TAG_END.lastIndex = cursor;
  if (!TAG_END.test(source)) return undefined;
  const end = TAG_END.lastIndex;
  return slash === "" ? { tag: { name, attributes, text: "" }, end } : { end };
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
