import { describe, expect, it } from "vite-plus/test";
import { parseOriginalFacts } from "./parse-original-facts";

const PHOTO = { v: 1, format: "jpeg", bytes: 1000, width: 40, height: 30, hdr: "no" };
const HDR_PHOTO = { ...PHOTO, hdr: "yes", hdrLayers: ["iso", "google"] };
const OTHER = { v: 1, format: "other", bytes: 1000, hdr: "unknown" };

describe("parseOriginalFacts", () => {
  it.each([PHOTO, HDR_PHOTO, OTHER])("reads a good record %#", (record) => {
    expect(parseOriginalFacts(record)).toEqual(record);
  });

  it("leaves out fields it does not know", () => {
    expect(parseOriginalFacts({ ...PHOTO, later: true })).toEqual(PHOTO);
  });

  it.each([
    ["nothing", undefined],
    ["a list", [PHOTO]],
    ["another version", { ...PHOTO, v: 2 }],
    ["an unknown format", { ...PHOTO, format: "avif" }],
    ["no bytes", { ...PHOTO, bytes: 0 }],
    ["part of a byte", { ...PHOTO, bytes: 1.5 }],
    ["a number as text", { ...PHOTO, bytes: "1000" }],
    ["too many bytes", { ...PHOTO, bytes: 100 * 1024 * 1024 + 1 }],
    ["no width", { ...PHOTO, width: undefined }],
    ["a side over 30,000", { ...PHOTO, width: 30_001 }],
    ["over 250 megapixels", { ...PHOTO, width: 20_000, height: 20_000 }],
    ["an unknown hdr", { ...PHOTO, hdr: true }],
    ["layers without hdr", { ...PHOTO, hdrLayers: ["iso"] }],
    ["hdr without layers", { ...PHOTO, hdr: "yes" }],
    ["an empty layer list", { ...HDR_PHOTO, hdrLayers: [] }],
    ["an unknown layer", { ...HDR_PHOTO, hdrLayers: ["iso", "canon"] }],
    ["a layer twice", { ...HDR_PHOTO, hdrLayers: ["iso", "iso"] }],
    ["another format with a size", { ...OTHER, width: 40, height: 30 }],
    ["another format with hdr", { ...OTHER, hdr: "yes", hdrLayers: ["iso"] }],
  ])("refuses %s", (_name, record) => {
    expect(parseOriginalFacts(record)).toBeUndefined();
  });
});
