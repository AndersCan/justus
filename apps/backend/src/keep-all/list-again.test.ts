import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createListAgain, LIST_AGAIN_MS } from "./list-again";

function ignore(): void {}

/** Records what is listed; a listing takes 50 ms, and one of `broken` fails. */
function recorder(broken?: string) {
  const listed: string[] = [];
  let running = 0;
  /** The most listings that ran at once. */
  const most = { atOnce: 0 };
  async function list(albumId: string): Promise<void> {
    running += 1;
    most.atOnce = Math.max(most.atOnce, running);
    listed.push(albumId);
    await new Promise((done) => setTimeout(done, 50));
    running -= 1;
    if (albumId === broken) throw new Error("disk");
  }
  return { listed, list, most };
}

describe("listing albums again with no page open", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists an album that keeps changing, but once per wait", async () => {
    const { listed, list } = recorder();
    const again = createListAgain({ list, log: ignore });
    for (let waited = 0; waited < 5 * LIST_AGAIN_MS; waited += 100) {
      again.soon("trip");
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(listed.length).toBeGreaterThanOrEqual(4);
    expect(listed.length).toBeLessThanOrEqual(5);
  });

  it("lists many albums one at a time, and one that changed meanwhile once more", async () => {
    const { listed, list, most } = recorder();
    const again = createListAgain({ list, log: ignore });
    for (const albumId of ["a", "b", "c"]) again.soon(albumId);
    await vi.advanceTimersByTimeAsync(LIST_AGAIN_MS + 60);
    again.soon("a");
    await vi.advanceTimersByTimeAsync(10 * LIST_AGAIN_MS);
    expect(listed).toEqual(["a", "b", "c", "a"]);
    expect(most.atOnce).toBe(1);
  });

  it("goes on after a listing that failed, and logs it", async () => {
    const { listed, list } = recorder("a");
    const logged: unknown[] = [];
    const again = createListAgain({ list, log: (event, fields) => logged.push([event, fields]) });
    again.soon("a");
    again.soon("b");
    await vi.advanceTimersByTimeAsync(10 * LIST_AGAIN_MS);
    expect(listed).toEqual(["a", "b"]);
    expect(logged).toEqual([["error", { where: "keepAll.list", folder: "a", err: "disk" }]]);
  });

  it("lists nothing after stop", async () => {
    const { listed, list } = recorder();
    const again = createListAgain({ list, log: ignore });
    again.soon("a");
    again.stop();
    again.soon("b");
    await vi.advanceTimersByTimeAsync(10 * LIST_AGAIN_MS);
    expect(listed).toEqual([]);
  });
});

describe("listing albums again, stopped in the middle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists no album queued behind one that is being listed when stop lands", async () => {
    const { listed, list } = recorder();
    const again = createListAgain({ list, log: ignore });
    again.soon("a");
    again.soon("b");
    // "a" is listed from LIST_AGAIN_MS on and takes 50 ms: stop lands while it runs.
    await vi.advanceTimersByTimeAsync(LIST_AGAIN_MS + 10);
    again.stop();
    await vi.advanceTimersByTimeAsync(10 * LIST_AGAIN_MS);
    expect(listed).toEqual(["a"]);
  });
});
