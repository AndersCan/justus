import { describe, expect, it } from "vite-plus/test";
import { hasHdrGainMap } from "./hdr-gain-map";

const encoder = new TextEncoder();
const MARKER = "urn:com:apple:photo:2020:aux:hdrgainmap";

interface AroundOptions {
  before: number;
  after: number;
}

/** `before` filler bytes, then `text`, then `after` filler bytes. */
function around(text: string, options: AroundOptions): Uint8Array {
  const head = new Uint8Array(options.before).fill(0x20);
  const tail = new Uint8Array(options.after).fill(0x20);
  return concat(head, encoder.encode(text), tail);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

describe("hasHdrGainMap", () => {
  it.each([
    ["the Apple aux type", "urn:com:apple:photo:2020:aux:hdrgainmap"],
    ["the Adobe namespace", "http://ns.adobe.com/hdr-gain-map/1.0/"],
    ["the ISO 21496-1 name", "urn:iso:std:iso:ts:21496:-1"],
    ["the Apple namespace", "http://ns.apple.com/HDRGainMap/1.0/"],
  ])("finds %s at the start, middle and end", (_label, marker) => {
    expect(hasHdrGainMap(around(marker, { before: 0, after: 100 }))).toBe(true);
    expect(hasHdrGainMap(around(marker, { before: 5000, after: 5000 }))).toBe(true);
    expect(hasHdrGainMap(around(marker, { before: 100, after: 0 }))).toBe(true);
  });

  it("finds a marker that starts with a byte also seen before it", () => {
    expect(hasHdrGainMap(encoder.encode("uuu" + MARKER))).toBe(true);
  });

  it("is false when no marker is present", () => {
    expect(hasHdrGainMap(encoder.encode("plain jpeg bytes, nothing to see"))).toBe(false);
  });

  it("is false for a marker cut off at the end of the file", () => {
    expect(hasHdrGainMap(encoder.encode("xxxx" + MARKER.slice(0, -1)))).toBe(false);
    expect(hasHdrGainMap(encoder.encode("http://ns.adobe.com/hdr-gain-map/"))).toBe(false);
  });

  it("is false for empty input", () => {
    expect(hasHdrGainMap(new Uint8Array(0))).toBe(false);
  });

  it("counts a tmap item type that follows an infe header", () => {
    expect(hasHdrGainMap(encoder.encode("infe\0\0\0\0tmap"))).toBe(true);
    expect(hasHdrGainMap(encoder.encode("infe" + "\0".repeat(8) + "tmap"))).toBe(true);
  });

  it("does not count a bare tmap", () => {
    expect(hasHdrGainMap(encoder.encode("some tmap box in a file"))).toBe(false);
  });

  it("does not count a tmap too far after an infe header", () => {
    const far = "infe" + "\0".repeat(40) + "tmap";
    expect(hasHdrGainMap(encoder.encode(far))).toBe(false);
  });

  it("does not count an infe header with a tmap cut off after it", () => {
    expect(hasHdrGainMap(encoder.encode("infe\0\0tma"))).toBe(false);
  });

  it("finds a tmap after an earlier infe that had none", () => {
    const bytes = encoder.encode("infe" + "\0".repeat(40) + "infe\0\0tmap");
    expect(hasHdrGainMap(bytes)).toBe(true);
  });

  it("scans a 15 MB file without choking", () => {
    const big = new Uint8Array(15 * 1024 * 1024).fill(0x68); // 'h' everywhere: the worst first byte
    expect(hasHdrGainMap(big)).toBe(false);
    big.set(encoder.encode(MARKER), big.length - MARKER.length);
    expect(hasHdrGainMap(big)).toBe(true);
  });
});
