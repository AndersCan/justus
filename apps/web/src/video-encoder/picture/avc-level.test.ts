import { describe, expect, it } from "vite-plus/test";
import { avcCodecString } from "./avc-level";
import { EncoderError } from "../encoder-error";

const picture = (width: number, height: number, framesPerSecond: number, bitrate = 5_000_000) => ({
  width,
  height,
  framesPerSecond,
  bitrate,
});

function errorOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected a throw");
}

describe("avcCodecString", () => {
  it("picks level 3.1 for 720p30", () => {
    expect(avcCodecString(picture(1280, 720, 30))).toBe("avc1.64001f");
  });

  it("picks the same level when the picture is portrait", () => {
    expect(avcCodecString(picture(720, 1280, 30))).toBe("avc1.64001f");
  });

  it("picks level 4.0 for 1080p30", () => {
    expect(avcCodecString(picture(1920, 1080, 30))).toBe("avc1.640028");
  });

  it("raises the level for a high bitrate", () => {
    expect(avcCodecString(picture(1280, 720, 30, 30_000_000))).toBe("avc1.640029");
  });

  it("refuses 1080p60", () => {
    const error = errorOf(() => avcCodecString(picture(1920, 1080, 60)));
    expect(error).toBeInstanceOf(EncoderError);
    expect(error).toMatchObject({ code: "cannot-encode" });
  });

  it("refuses 4K", () => {
    const error = errorOf(() => avcCodecString(picture(3840, 2160, 30)));
    expect(error).toMatchObject({ code: "cannot-encode" });
  });
});
