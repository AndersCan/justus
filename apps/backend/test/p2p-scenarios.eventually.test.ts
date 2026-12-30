import { describe, expect, it } from "vite-plus/test";
import { eventually } from "./p2p-scenarios.ts";

describe("eventually", () => {
  it("returns the first value that passes", async () => {
    let calls = 0;
    const value = await eventually(
      async () => ++calls,
      (n) => n >= 3,
      "the count",
      5_000,
    );
    expect(value).toBe(3);
  });

  it("fails at its deadline when a probe never answers, not after the probe's own wait", async () => {
    const started = Date.now();
    const never = () => new Promise<number>(() => {});
    await expect(eventually(never, () => true, "a hang", 300)).rejects.toThrow(
      "the probe never answered",
    );
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("names the last value seen when a later probe never answers", async () => {
    let calls = 0;
    const probe = () => (++calls === 1 ? Promise.resolve("first") : new Promise<string>(() => {}));
    await expect(eventually(probe, () => false, "a value", 300)).rejects.toThrow('last: "first"');
  });

  it("does not fail on a late rejection of an abandoned probe", async () => {
    let reject!: (e: Error) => void;
    const probe = () => new Promise<number>((_, r) => (reject = r));
    const pending = eventually(probe, () => true, "a late error", 100);
    await expect(pending).rejects.toThrow("the probe never answered");
    reject(new Error("late"));
    await new Promise((r) => setTimeout(r, 10));
  });

  it("names the last value when every answer fails the check before the deadline", async () => {
    let calls = 0;
    function probe(): Promise<number> {
      calls += 1;
      return Promise.resolve(calls);
    }
    await expect(eventually(probe, () => false, "a count", 150)).rejects.toThrow(
      /^timed out waiting for a count; last: \d+$/,
    );
  });

  it("keeps an answer that lands just after the deadline", async () => {
    const late = () => new Promise<string>((r) => setTimeout(() => r("b"), 50));
    await expect(eventually(late, (v) => v === "b", "a late answer", 0)).resolves.toBe("b");
  });
});
