import { readFourcc, readU32, readU8 } from "../../video/mp4/byte-fields";
import type { HeaderReader } from "./header-reader";
import type { PhotoHeader } from "./photo-header";

const FIRST_CHUNK = 8;
const CHUNK_EXTRA_BYTES = 12;
/** The file mark, and the size in its first chunk. */
const LAYER_HEAD_BYTES = 24;

/** Reads the chunks before the picture data: decoders look for the animation chunk only there. */
export async function inspectPng(reader: HeaderReader): Promise<PhotoHeader | undefined> {
  const head = await reader.read(FIRST_CHUNK, 16);
  const isHeader = readU32(head, 0) === 13 && readFourcc(head, 4) === "IHDR";
  if (!isHeader) return reader.fail("broken");
  const width = readU32(head, 8);
  const height = readU32(head, 12);
  const isDeep = readU8(await reader.read(FIRST_CHUNK + 16, 1), 0) > 8;
  let hdr: PhotoHeader["hdr"] = "no";
  let innerPixels = 0;
  let cursor = FIRST_CHUNK + CHUNK_EXTRA_BYTES + 13;
  while (reader.takePart()) {
    const chunk = await reader.read(cursor, 8);
    const type = readFourcc(chunk, 4);
    if (type === "acTL") return reader.fail("animated");
    if (type === "IDAT") {
      const pixels = width * height;
      return {
        format: "png",
        width,
        height,
        hdr,
        hdrLayers: [],
        maybeMotion: false,
        codedPixels: pixels,
        isDeep,
        innerPixels,
        progressivePixels: 0,
      };
    }
    if (type === "cICP") {
      const transfer = readU8(await reader.read(cursor + 8, 2), 1);
      if (isHdrTransfer(transfer)) hdr = "unknown";
    }
    if (type === "gdAT") {
      // A whole PNG: the HDR layer, which Android reads since version 16.
      const layer = await reader.read(cursor + 8, Math.min(readU32(chunk, 0), LAYER_HEAD_BYTES));
      innerPixels = Math.max(innerPixels, readU32(layer, 16) * readU32(layer, 20));
      hdr = "unknown";
    }
    cursor += CHUNK_EXTRA_BYTES + readU32(chunk, 0);
  }
  return undefined;
}

/** PQ and HLG, the two brightness curves of HDR pictures that carry no layer (ITU-T H.273). */
export function isHdrTransfer(transfer: number): boolean {
  return transfer === 16 || transfer === 18;
}
