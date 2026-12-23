import { VIDEO_LIMITS } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { SPARE_BYTES } from "../albums/move-space.ts";
import { type NotSent, whyNotFetchVideo } from "./fetch-room.ts";

interface Phone {
  size: number;
  here?: number;
  bytesHere?: () => Promise<number>;
  free?: number;
  isRunning?: boolean;
}

function ask(phone: Phone): Promise<NotSent | undefined> {
  const { size, here = 0, free, isRunning = false } = phone;
  const { bytesHere = () => Promise.resolve(here) } = phone;
  return whyNotFetchVideo({
    drive: { bytesHere },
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

  it("needs room for the whole file when the look for what is here runs out of time", async () => {
    const late = Object.assign(new Error("no answer"), { code: "REQUEST_TIMEOUT" });
    function bytesHere() {
      return Promise.reject(late);
    }
    expect(await ask({ size: 1_000, bytesHere, free: SPARE_BYTES + 1_000 })).toBeUndefined();
    expect(await ask({ size: 1_000, bytesHere, free: SPARE_BYTES + 999 })).toBe("noSpace");
  });

  it("goes on with a running video when that look runs out of time, while there is spare space", async () => {
    const late = Object.assign(new Error("no answer"), { code: "REQUEST_TIMEOUT" });
    function bytesHere() {
      return Promise.reject(late);
    }
    const running = { size: 200 * 1024 * 1024, bytesHere, isRunning: true };
    expect(await ask({ ...running, free: SPARE_BYTES / 2 })).toBeUndefined();
    expect(await ask({ ...running, free: SPARE_BYTES / 2 - 1 })).toBe("noSpace");
  });

  it("does not hide another failure of that look", async () => {
    function bytesHere() {
      return Promise.reject(new Error("drive closed"));
    }
    await expect(ask({ size: 1_000, bytesHere, free: 0 })).rejects.toThrow("drive closed");
  });

  it("may use half of the spare space once it is running, on top of the missing bytes", async () => {
    const running = { size: 1_000, here: 600, isRunning: true };
    expect(await ask({ ...running, free: SPARE_BYTES / 2 + 400 })).toBeUndefined();
    expect(await ask({ ...running, free: SPARE_BYTES / 2 + 399 })).toBe("noSpace");
  });

  it("leaves half of the spare space free when several videos are played in turn", async () => {
    const size = 12 * 1024 * 1024;
    let free = SPARE_BYTES + size;
    const played: boolean[] = [];
    // All were let in and closed a moment ago, before any of them was fetched.
    for (let video = 0; video < 7; video++) {
      const isPlayed = (await ask({ size, free, isRunning: true })) === undefined;
      if (isPlayed) free -= size;
      played.push(isPlayed);
    }
    expect(played).toEqual([true, true, true, false, false, false, false]);
    expect(free).toBeGreaterThanOrEqual(SPARE_BYTES / 2);
  });
});
