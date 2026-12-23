import { expect, test } from "vite-plus/test";
import { isShorter } from "./is-shorter";

test("a dropped last frame is no loss, half a video is", () => {
  expect(isShorter(9_967, { promisedMs: 10_000 })).toBe(false);
  expect(isShorter(5_000, { promisedMs: 10_000 })).toBe(true);
});

test("a long video may lose two in a hundred, a longer one is no loss", () => {
  expect(isShorter(98_500, { promisedMs: 100_000 })).toBe(false);
  expect(isShorter(97_500, { promisedMs: 100_000 })).toBe(true);
  expect(isShorter(20_000, { promisedMs: 10_000 })).toBe(false);
});
