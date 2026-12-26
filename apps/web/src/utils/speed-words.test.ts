import { describe, expect, it } from "vite-plus/test";
import { speedMegabytes } from "./speed-words";

describe("speedMegabytes", () => {
  it.each([
    [0, undefined],
    [399_999, undefined],
    [400_000, "0.4"],
    [1_200_000, "1.2"],
    [9_940_000, "9.9"],
    [9_950_000, "10"],
    [10_000_000, "10"],
    [32_400_000, "32"],
    [123_456_789, "123"],
  ])("%d bytes a second reads as %s", (bytes, text) => {
    expect(speedMegabytes(bytes)).toBe(text);
  });
});
