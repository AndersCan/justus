import { describe, expect, it } from "vite-plus/test";
import { i420Bytes, rgbaToI420 } from "./video-yuv";

function image(width: number, height: number, pixels: [number, number, number][]) {
  return {
    data: Uint8ClampedArray.from(pixels.flatMap(([r, g, b]) => [r, g, b, 255])),
    width,
    height,
  };
}

function convert(width: number, height: number, pixels: [number, number, number][]): number[] {
  const target = new Uint8Array(i420Bytes(width, height));
  rgbaToI420(image(width, height, pixels), target);
  return Array.from(target);
}

const BLACK: [number, number, number] = [0, 0, 0];
const WHITE: [number, number, number] = [255, 255, 255];
const RED: [number, number, number] = [255, 0, 0];
const BLUE: [number, number, number] = [0, 0, 255];

describe("rgbaToI420", () => {
  it("writes black as Y 16 and neutral chroma", () => {
    expect(convert(2, 2, [BLACK, BLACK, BLACK, BLACK])).toEqual([16, 16, 16, 16, 128, 128]);
  });

  it("writes white as Y 235 and neutral chroma", () => {
    expect(convert(2, 2, [WHITE, WHITE, WHITE, WHITE])).toEqual([235, 235, 235, 235, 128, 128]);
  });

  it("writes pure red", () => {
    expect(convert(2, 2, [RED, RED, RED, RED])).toEqual([63, 63, 63, 63, 102, 240]);
  });

  it("writes a 4x2 image with red on the left and blue on the right", () => {
    const row = [RED, RED, BLUE, BLUE];
    expect(convert(4, 2, [...row, ...row])).toEqual([
      63, 63, 32, 32, 63, 63, 32, 32, 102, 240, 240, 118,
    ]);
  });
});
