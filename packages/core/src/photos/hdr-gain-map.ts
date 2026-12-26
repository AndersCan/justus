/**
 * Tells whether a photo file carries HDR data: a gain map that lets a screen
 * with more range show highlights the shared SDR copy cannot. Runs in the web
 * page, so it reads bytes only: no Node or Buffer APIs, no string conversion of
 * the whole file.
 */

/** The character codes of an ASCII text. Not TextEncoder: the worklet loads this file too, and Bare has none. */
function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

/** Markers that name a gain map wherever they sit in the file. */
const GAIN_MAP_MARKERS = [
  "urn:com:apple:photo:2020:aux:hdrgainmap",
  "http://ns.adobe.com/hdr-gain-map/1.0/",
  "urn:iso:std:iso:ts:21496:-1",
  "http://ns.apple.com/HDRGainMap/1.0/",
].map(ascii);

const INFE = ascii("infe");
const TMAP = ascii("tmap");

/** How far past the `infe` tag a `tmap` item type may start, in bytes. */
const TMAP_WINDOW = 16;

interface IndexOfBytesOptions {
  needle: Uint8Array;
  from: number;
}

/** Index of `needle` in `haystack` at or after `from`, or -1. Scans on the first byte natively. */
function indexOfBytes(haystack: Uint8Array, options: IndexOfBytesOptions): number {
  const { needle, from } = options;
  const first = needle[0];
  let start = haystack.indexOf(first, from);
  while (start !== -1 && start + needle.length <= haystack.length) {
    let offset = 1;
    while (offset < needle.length && haystack[start + offset] === needle[offset]) offset++;
    if (offset === needle.length) return start;
    start = haystack.indexOf(first, start + 1);
  }
  return -1;
}

/**
 * True when `bytes` contain a gain-map marker. A HEIC with an ISO gain map
 * names it with the item type `tmap`, so `tmap` counts only when an `infe`
 * item-info box header comes right before it (within `TMAP_WINDOW` bytes).
 */
export function hasHdrGainMap(bytes: Uint8Array): boolean {
  for (const marker of GAIN_MAP_MARKERS) {
    if (indexOfBytes(bytes, { needle: marker, from: 0 }) !== -1) return true;
  }
  let infe = indexOfBytes(bytes, { needle: INFE, from: 0 });
  while (infe !== -1) {
    const end = Math.min(bytes.length, infe + INFE.length + TMAP_WINDOW);
    const window = bytes.subarray(0, end);
    if (indexOfBytes(window, { needle: TMAP, from: infe + INFE.length }) !== -1) return true;
    infe = indexOfBytes(bytes, { needle: INFE, from: infe + 1 });
  }
  return false;
}
