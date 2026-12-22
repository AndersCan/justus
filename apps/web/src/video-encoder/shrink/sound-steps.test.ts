import { AudioSample } from "mediabunny";
import { describe, expect, it } from "vite-plus/test";
import { encodeSoundSteps, type EncodeSoundOptions } from "./sound-steps";

const takenBack = () => new DOMException("reclaimed", "QuotaExceededError");

async function* sound(failure?: Error) {
  if (failure) {
    throw failure;
  }
  yield new AudioSample({
    data: new Float32Array(480),
    format: "f32",
    numberOfChannels: 1,
    sampleRate: 48_000,
    timestamp: 0,
  });
}

async function run(options: Pick<EncodeSoundOptions, "sink" | "source">): Promise<void> {
  const range = { start: 0, end: 1 };
  for await (const _seconds of encodeSoundSteps({ ...options, range, origin: 0 })) {
    // Only the error matters here.
  }
}

const source = { add: async () => {}, close: () => {} };

describe("encodeSoundSteps", () => {
  it("a decoder the browser took back is an interruption", async () => {
    const sink = { samples: () => sound(takenBack()) };
    await expect(run({ sink, source })).rejects.toMatchObject({ code: "interrupted" });
  });

  it("an encoder the browser took back is an interruption", async () => {
    const add = () => Promise.reject(takenBack());
    const sink = { samples: () => sound() };
    await expect(run({ sink, source: { ...source, add } })).rejects.toMatchObject({
      code: "interrupted",
    });
  });

  it("sound that cannot be decoded is unreadable", async () => {
    const sink = { samples: () => sound(new DOMException("bad", "EncodingError")) };
    await expect(run({ sink, source })).rejects.toMatchObject({ code: "unreadable" });
  });
});
