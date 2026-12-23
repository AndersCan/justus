import { VIDEO_LIMITS } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { SPARE_BYTES } from "../albums/move-space.ts";
import { type NotSent, whyNotFetchVideo } from "./fetch-room.ts";

interface Phone {
  size: number;
  here?: number;
  bytesHere?: () => Promise<number>;
  free?: number;
}

function ask(phone: Phone): Promise<NotSent | undefined> {
  const { size, here = 0, bytesHere = () => Promise.resolve(here), free } = phone;
  return whyNotFetchVideo({
    drive: { bytesHere },
    path: "/photos/clip.mp4",
    size,
    freeBytes: () => free,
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

  it("does not hide another failure of that look", async () => {
    function bytesHere() {
      return Promise.reject(new Error("drive closed"));
    }
    await expect(ask({ size: 1_000, bytesHere, free: 0 })).rejects.toThrow("drive closed");
  });
});
