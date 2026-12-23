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

it("tells a person what to do about a file that Justus did not get", () => {
  const reasons = ["notDownloaded", "noAccess", "copyProtected"] as const;
  const texts = reasons.map((reason) =>
    videoStateText({ state: "notAdded", reason, quality: "default" }),
  );
  expect(texts).toEqual([
    "Not added. This video is stored online, and this device couldn't download it. Check your internet connection, then pick it again.",
    "Not added. This device didn't let Justus open the video. If it's stored online, download it to this device first. Then pick it again.",
    "Not added. This video is protected against copying, so no device can add it.",
  ]);
});
