import { expect, it } from "vite-plus/test";
import { saveReason } from "../add-video/failure-reasons";
import { highSwitchText, isLargeCopy, videoStateText } from "./video-add-words";

it("names the quality a video starts again in", () => {
  expect(
    videoStateText({ state: "restarting", reason: undefined, quality: "high", sizes: undefined }),
  ).toBe("Starting again in Full HD…");
  expect(
    videoStateText({
      state: "restarting",
      reason: undefined,
      quality: "default",
      sizes: undefined,
    }),
  ).toBe("Starting again in HD…");
});

it("does not promise a smaller copy when the size stays the same", () => {
  const sizes = { original: 8_020_000, default: 4_000_000, high: 7_990_000 };
  const row = { state: "shrinking", reason: undefined, sizes } as const;
  expect(videoStateText({ ...row, quality: "high" })).toBe("Making a Full HD copy, about 8.0 MB…");
  expect(highSwitchText(sizes, { quality: "default" })).toBe(
    "Turn on for Full HD, about 8.0 MB. Everyone who plays it downloads it too, using their own data and storage.",
  );
});

it("tells a person what to do about a file that Justus did not get", () => {
  const reasons = ["notDownloaded", "noAccess", "copyProtected"] as const;
  const texts = reasons.map((reason) =>
    videoStateText({ state: "notAdded", reason, quality: "default", sizes: undefined }),
  );
  expect(texts).toEqual([
    "Not added. The video had to be downloaded first, and that didn't work. Check your internet, then pick it again.",
    "Not added. Justus wasn't allowed to open the video. If it isn't downloaded yet, download it first, then pick it again.",
    "Not added. This video is protected against copying, so no phone or computer can add it.",
  ]);
});

it("says of a store that takes no writes what it says for a photo", () => {
  const reason = saveReason("justus.photos/store-locked");
  const row = { state: "notAdded", reason, quality: "default", sizes: undefined } as const;
  expect(videoStateText(row)).toBe("Close Justus and open it again to add or clear photos.");
});

it("goes by the copy being made, not by the picked file, to call a video large", () => {
  const row = { state: "shrinking", reason: undefined, quality: "default" } as const;
  const original = 3_000_000_000;
  expect(isLargeCopy({ ...row, sizes: { original, default: 250_000_000 } })).toBe(false);
  expect(isLargeCopy({ ...row, sizes: { original, default: 250_000_001 } })).toBe(true);
});

it("stops calling a video large once it is added or given up on", () => {
  const sizes = { original: 3_000_000_000, default: 900_000_000 };
  const row = { quality: "default", sizes } as const;
  expect(isLargeCopy({ ...row, state: "added", reason: undefined })).toBe(false);
  expect(isLargeCopy({ ...row, state: "notAdded", reason: "tooBig" })).toBe(false);
});
