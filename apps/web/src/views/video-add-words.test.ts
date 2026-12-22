import { expect, it } from "vite-plus/test";
import { videoStateText } from "./video-add-words";

it("names the quality a video starts again in", () => {
  expect(videoStateText({ state: "restarting", reason: undefined, quality: "high" })).toBe(
    "Starting again in high quality…",
  );
  expect(videoStateText({ state: "restarting", reason: undefined, quality: "default" })).toBe(
    "Starting again in normal quality…",
  );
});
