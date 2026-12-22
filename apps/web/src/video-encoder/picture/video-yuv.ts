export interface RgbaImage {
  data: Uint8ClampedArray;
  /** Even. */
  width: number;
  /** Even. */
  height: number;
}

/** What `rgbaToI420` writes, for the frame that carries it. */
export const VIDEO_COLOR: VideoColorSpaceInit = {
  primaries: "bt709",
  transfer: "bt709",
  matrix: "bt709",
  fullRange: false,
};

export function i420Bytes(width: number, height: number): number {
  return (width * height * 3) / 2;
}

const RGBA = 4;
/** Fixed point: 16 bits after the point, and half a step so that `>>` rounds. */
const HALF = 1 << 15;
const BLACK = (16 << 16) + HALF;
const NEUTRAL = (128 << 16) + HALF;

/**
 * BT.709, limited range, 4:2:0. Browsers turn a canvas into full-range video, which some players
 * show with crushed blacks.
 */
export function rgbaToI420(image: RgbaImage, target: Uint8Array): void {
  const { data, width, height } = image;
  const pixels = width * height;
  for (let pixel = 0, at = 0; pixel < pixels; pixel += 1, at += RGBA) {
    const luma = 11_966 * data[at]! + 40_254 * data[at + 1]! + 4064 * data[at + 2]!;
    target[pixel] = (luma + BLACK) >> 16;
  }
  const rowBytes = width * RGBA;
  let blueAt = pixels;
  let redAt = pixels + pixels / 4;
  for (let top = 0; top < pixels * RGBA; top += rowBytes * 2) {
    for (let at = top; at < top + rowBytes; at += RGBA * 2) {
      const below = at + rowBytes;
      const red = data[at]! + data[at + 4]! + data[below]! + data[below + 4]!;
      const green = data[at + 1]! + data[at + 5]! + data[below + 1]! + data[below + 5]!;
      const blue = data[at + 2]! + data[at + 6]! + data[below + 2]! + data[below + 6]!;
      target[blueAt] = (((-6596 * red - 22_189 * green + 28_784 * blue) >> 2) + NEUTRAL) >> 16;
      target[redAt] = (((28_784 * red - 26_145 * green - 2639 * blue) >> 2) + NEUTRAL) >> 16;
      blueAt += 1;
      redAt += 1;
    }
  }
}
