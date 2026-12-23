import { expect, it } from "vite-plus/test";
import { highSwitchText, videoStateText } from "./video-add-words";

it("names the quality a video starts again in", () => {
  expect(
    videoStateText({ state: "restarting", reason: undefined, quality: "high", sizes: undefined }),
  ).toBe("Starting again in high quality…");
  expect(
    videoStateText({
      state: "restarting",
      reason: undefined,
      quality: "default",
      sizes: undefined,
    }),
  ).toBe("Starting again in normal quality…");
});

it("does not promise a smaller copy when the size stays the same", () => {
  const sizes = { original: 8_020_000, default: 4_000_000, high: 7_990_000 };
  const row = { state: "shrinking", reason: undefined, sizes } as const;
  expect(videoStateText({ ...row, quality: "high" })).toBe("Making a copy, about 8.0 MB…");
  expect(highSwitchText(sizes, { quality: "default" })).toBe(
    "Turn on for a sharper copy: about 8.0 MB instead of 4.0 MB. Everyone who plays it downloads it too, using their own data and storage.",
  );
});

it("tells a person what to do about a file that Justus did not get", () => {
  const reasons = ["notDownloaded", "noAccess", "copyProtected"] as const;
  const texts = reasons.map((reason) =>
    videoStateText({ state: "notAdded", reason, quality: "default", sizes: undefined }),
  );
  expect(texts).toEqual([
    "Not added. The video isn't on this phone and didn't download. Check your internet, then pick it again.",
    "Not added. Your phone didn't let Justus open the video. If it isn't on this phone yet, download it first, then pick it again.",
    "Not added. This video is protected against copying, so no phone can add it.",
  ]);
});
