import { VIDEO_LIMITS } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { SPARE_BYTES } from "../albums/move-space.ts";
import { mayFetchVideo } from "./fetch-room.ts";

interface Phone {
  size: number;
  here?: number;
  free?: number;
}

function ask({ size, here = 0, free }: Phone): Promise<boolean> {
  return mayFetchVideo({
    drive: { bytesHere: () => Promise.resolve(here) },
    path: "/photos/clip.mp4",
    size,
    freeBytes: () => free,
    log: () => {},
  });
}

describe("fetching another person's video", () => {
  it("is allowed up to the limit for adding one, and not above it even when it is here", async () => {
    const { bytes } = VIDEO_LIMITS;
    expect(await ask({ size: bytes })).toBe(true);
    expect(await ask({ size: bytes + 1 })).toBe(false);
    expect(await ask({ size: bytes + 1, here: bytes + 1 })).toBe(false);
  });

  it("needs room only for the bytes that are not here, on top of the spare space", async () => {
    expect(await ask({ size: 1_000, free: SPARE_BYTES + 1_000 })).toBe(true);
    expect(await ask({ size: 1_000, free: SPARE_BYTES + 999 })).toBe(false);
    expect(await ask({ size: 1_000, here: 600, free: SPARE_BYTES + 400 })).toBe(true);
    expect(await ask({ size: 1_000, here: 600, free: SPARE_BYTES + 399 })).toBe(false);
    expect(await ask({ size: 1_000, here: 1_000, free: 0 })).toBe(true);
    // The phone does not say how much is free: allowed, as adding a video is.
    expect(await ask({ size: 1_000, free: undefined })).toBe(true);
  });
});
