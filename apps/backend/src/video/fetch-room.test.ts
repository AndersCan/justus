import { VIDEO_LIMITS } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { SPARE_BYTES } from "../albums/move-space.ts";
import { type NotSent, whyNotFetchVideo } from "./fetch-room.ts";

interface Phone {
  size: number;
  here?: number;
  free?: number;
  isRunning?: boolean;
}

function ask(phone: Phone): Promise<NotSent | undefined> {
  const { size, here = 0, free, isRunning = false } = phone;
  return whyNotFetchVideo({
    drive: { bytesHere: () => Promise.resolve(here) },
    path: "/photos/clip.mp4",
    size,
    freeBytes: () => free,
    isRunning,
    log: () => {},
  });
}

describe("fetching another person's video", () => {
  it("is allowed up to the limit for adding one, and not above it even when it is here", async () => {
    const { bytes } = VIDEO_LIMITS;
    expect(await ask({ size: bytes })).toBeUndefined();
    expect(await ask({ size: bytes + 1 })).toBe("tooLarge");
    expect(await ask({ size: bytes + 1, here: bytes + 1 })).toBe("tooLarge");
  });

  it("needs room only for the bytes that are not here, on top of the spare space", async () => {
    expect(await ask({ size: 1_000, free: SPARE_BYTES + 1_000 })).toBeUndefined();
    expect(await ask({ size: 1_000, free: SPARE_BYTES + 999 })).toBe("noSpace");
    expect(await ask({ size: 1_000, here: 600, free: SPARE_BYTES + 400 })).toBeUndefined();
    expect(await ask({ size: 1_000, here: 600, free: SPARE_BYTES + 399 })).toBe("noSpace");
    expect(await ask({ size: 1_000, here: 1_000, free: 0 })).toBeUndefined();
  });

  it("may use the spare space once it is running, and needs room for the missing bytes", async () => {
    const running = { size: 1_000, here: 600, isRunning: true };
    expect(await ask({ ...running, free: 400 })).toBeUndefined();
    expect(await ask({ ...running, free: 399 })).toBe("noSpace");
  });
});
