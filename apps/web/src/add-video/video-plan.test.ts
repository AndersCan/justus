import { expect, it } from "vite-plus/test";
import { withoutLargeHigh } from "./video-plan";

it("offers High up to the size that counts as large", () => {
  const sizes = { original: 900_000_000, default: 125_000_000, high: 250_000_000 };
  expect(withoutLargeHigh(sizes)).toEqual(sizes);
});

it("keeps only the size of a High copy that would be large", () => {
  const sizes = { original: 900_000_000, default: 125_000_001 };
  expect(withoutLargeHigh({ ...sizes, high: 250_000_001 })).toEqual({
    ...sizes,
    highTooLarge: 250_000_001,
  });
});

it("has nothing to say about High where it was no option anyway", () => {
  const sizes = { original: 900_000_000, default: 300_000_000 };
  expect(withoutLargeHigh(sizes)).toEqual(sizes);
});
