import { readFourcc, readU8 } from "../../video/mp4/byte-fields";
import type { HeaderReader } from "./header-reader";
import type { PhotoHeader } from "./photo-header";

const FIRST_CHUNK = 12;
const ANIMATION_FLAG = 2;

interface Size {
  width: number;
  height: number;
}

/** The size comes from the picture itself; a file that states another one is refused. */
export async function inspectWebp(reader: HeaderReader): Promise<PhotoHeader | undefined> {
  let stated: Size | undefined;
  let cursor = FIRST_CHUNK;
  while (reader.takePart()) {
    const head = await reader.read(cursor, 8);
    const type = readFourcc(head, 0);
    const length = littleU24(head, 4) + readU8(head, 7) * 2 ** 24;
    const isKnown = type === "VP8X" || type === "VP8 " || type === "VP8L";
    const isAnimated = type === "ANIM" || type === "ANMF";
    if (isAnimated) return reader.fail("animated");
    if (isKnown) {
      const body = await reader.read(cursor + 8, 10);
      const size = readSize(body, { type });
      if (size === undefined) return reader.fail("broken");
      if (type !== "VP8X") return checkedHeader(reader, { size, stated });
      if ((readU8(body, 0) & ANIMATION_FLAG) !== 0) return reader.fail("animated");
      stated = size;
    }
    cursor += 8 + length + (length % 2);
  }
  return undefined;
}

interface CheckedHeaderOptions {
  size: Size;
  stated: Size | undefined;
}

function checkedHeader(
  reader: HeaderReader,
  options: CheckedHeaderOptions,
): PhotoHeader | undefined {
  const { width, height } = options.size;
  const stated = options.stated ?? options.size;
  if (stated.width !== width || stated.height !== height) return reader.fail("size-mismatch");
  return {
    format: "webp",
    width,
    height,
    hdr: "no",
    hdrLayers: [],
    maybeMotion: false,
    codedPixels: width * height,
    innerPixels: 0,
    progressivePixels: 0,
  };
}

interface ReadSizeOptions {
  type: "VP8X" | "VP8 " | "VP8L";
}

function readSize(body: Uint8Array, options: ReadSizeOptions): Size | undefined {
  switch (options.type) {
    case "VP8X":
      return { width: littleU24(body, 4) + 1, height: littleU24(body, 7) + 1 };
    case "VP8 ": {
      if (littleU24(body, 3) !== 0x2a019d) return undefined;
      return { width: littleU24(body, 6) & 0x3fff, height: (littleU24(body, 7) >> 8) & 0x3fff };
    }
    case "VP8L": {
      if (readU8(body, 0) !== 0x2f) return undefined;
      const height = (littleU24(body, 2) >> 6) & 0x3fff;
      return { width: (littleU24(body, 1) & 0x3fff) + 1, height: height + 1 };
    }
  }
}

function littleU24(bytes: Uint8Array, offset: number): number {
  const low = readU8(bytes, offset) + readU8(bytes, offset + 1) * 256;
  return low + readU8(bytes, offset + 2) * 65536;
}
