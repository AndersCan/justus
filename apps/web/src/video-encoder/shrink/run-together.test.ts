import { describe, expect, it } from "vite-plus/test";
import { runTogether, type TrackSteps } from "./run-together";
import { EncoderError } from "../encoder-error";

async function* track(name: string, log: string[], values: number[], failAt = -1): TrackSteps {
  try {
    for (const [index, value] of values.entries()) {
      if (index === failAt) {
        throw new Error("boom");
      }
      log.push(name);
      yield value;
    }
  } finally {
    log.push(`closed:${name}`);
  }
}

function options(
  controller = new AbortController(),
  onSeconds: (seconds: number) => void = () => {},
) {
  return { signal: controller.signal, onSeconds };
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("runTogether", () => {
  it("always advances the track that is behind", async () => {
    const log: string[] = [];
    await runTogether(
      [track("a", log, [1, 2, 3]), track("b", log, [0.5, 1.5, 2.5, 3.5])],
      options(),
    );
    expect(log.filter((name) => !name.startsWith("closed:"))).toEqual([
      "a",
      "b",
      "b",
      "a",
      "b",
      "a",
      "b",
    ]);
  });

  it("aborts with cancelled once the signal is aborted", async () => {
    const log: string[] = [];
    const controller = new AbortController();
    const error = await errorOf(
      runTogether(
        [track("a", log, [1, 2, 3])],
        options(controller, () => controller.abort()),
      ),
    );
    expect(error).toBeInstanceOf(EncoderError);
    expect(error).toMatchObject({ code: "cancelled" });
  });

  it("does not start when already aborted", async () => {
    const log: string[] = [];
    const controller = new AbortController();
    controller.abort();
    const error = await errorOf(runTogether([track("a", log, [1])], options(controller)));
    expect(error).toMatchObject({ code: "cancelled" });
    expect(log).toEqual([]);
  });

  it("returns every generator when one track throws", async () => {
    const log: string[] = [];
    const error = await errorOf(
      runTogether([track("a", log, [1, 2], 1), track("b", log, [0.5, 1.5, 2.5])], options()),
    );
    expect(error).toMatchObject({ message: "boom" });
    expect(log).toContain("closed:a");
    expect(log).toContain("closed:b");
  });
});
