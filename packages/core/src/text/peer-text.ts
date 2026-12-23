/** Most combining marks kept on one base character. Enough for stacked vowel signs and niqqud. */
const MAX_MARKS_PER_BASE = 4;

/** Hangul fillers and the halfwidth filler: invisible letters that are not format characters. */
const INVISIBLE_LETTERS = new Set([0x3164, 0x115f, 0x1160, 0xffa0]);

const NEL = 0x85;
const BOM = 0xfeff;
const ZWNJ = 0x200c;
const ZWJ = 0x200d;

const MARK = /\p{Mn}|\p{Mc}|\p{Me}/u;
const HIDDEN = /\p{Cc}|\p{Cf}|\p{Co}|\p{Cs}/u;

function isVariationSelector(cp: number): boolean {
  return (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef);
}

/** Whitespace, including the next-line control character; the byte order mark is not whitespace. */
function isSpace(ch: string): boolean {
  if (ch.codePointAt(0) === NEL) return true;
  return ch.codePointAt(0) !== BOM && /\s/u.test(ch);
}

/**
 * Cleans a name or label that came off another phone so it reads as the person typed it.
 *
 * Removed: control characters, format characters (bidi controls, zero-width and invisible
 * ones, tag characters), private use, lone surrogates, and the invisible letter fillers.
 * Kept: ZWJ and ZWNJ between two visible characters (emoji sequences, Persian, Hindi), and one
 * variation selector per base. Combining marks stay, up to {@link MAX_MARKS_PER_BASE} per base.
 * Whitespace runs become one space. The result is trimmed and cut to `max` code points, so a
 * surrogate pair is never split. Returns "" when nothing visible is left.
 */
export function cleanPeerText(value: string, max: number): string {
  const cps = Array.from(value);
  const out: string[] = [];
  let marks = 0;
  let selectors = 0;
  let pendingSpace = false;

  for (let i = 0; i < cps.length && out.length < max; i++) {
    const ch = cps[i];
    if (isSpace(ch)) {
      pendingSpace = out.length > 0;
      continue;
    }
    const cp = ch.codePointAt(0) ?? 0;
    const next = i + 1 < cps.length ? cps[i + 1] : "";
    const attaches = out.length > 0 && !pendingSpace;

    if (cp === ZWJ || cp === ZWNJ) {
      // Joins two visible characters; at an end, or beside a space, it only hides.
      if (!attaches || next === "" || isSpace(next)) continue;
      marks = 0;
      selectors = 0;
    } else if (isVariationSelector(cp)) {
      if (!attaches || selectors > 0) continue;
      selectors++;
    } else if (MARK.test(ch)) {
      if (!attaches || marks >= MAX_MARKS_PER_BASE) continue;
      marks++;
    } else if (HIDDEN.test(ch) || INVISIBLE_LETTERS.has(cp)) {
      continue;
    } else {
      marks = 0;
      selectors = 0;
    }

    if (pendingSpace) out.push(" ");
    pendingSpace = false;
    out.push(ch);
  }

  // A joiner can be the last kept character when the cut or a hidden character follows it.
  while (out.length > 0) {
    const last = out[out.length - 1].codePointAt(0);
    if (last !== ZWJ && last !== ZWNJ && last !== 0x20) break;
    out.pop();
  }
  return out.join("");
}
