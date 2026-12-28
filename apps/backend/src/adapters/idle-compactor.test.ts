import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createIdleCompactor } from "./idle-compactor.ts";

type Done = { ms: number; clearedBytes: number; error?: unknown };

interface SetupOptions {
  minBytes?: number;
}

/** Hand-written store: each run takes the next scripted outcome, else resolves. */
function fakeStore(outcomes: Array<() => Promise<void>> = []) {
  let starts = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  return {
    get starts() {
      return starts;
    },
    get maxInFlight() {
      return maxInFlight;
    },
    compact(): Promise<unknown> {
      starts++;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const outcome = outcomes.shift() ?? (() => Promise.resolve());
      return outcome().finally(() => {
        inFlight--;
      });
    },
  };
}

function setup(outcomes: Array<() => Promise<void>> = [], options: SetupOptions = {}) {
  const store = fakeStore(outcomes);
  const done: Done[] = [];
  const c = createIdleCompactor({
    compact: () => store.compact(),
    minBytes: options.minBytes ?? 100,
    idleMs: 1000,
    onDone: (run) => {
      done.push(run);
    },
  });
  return { store, done, c };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createIdleCompactor", () => {
  it("never runs below the threshold and arms no timer", async () => {
    const { store, c } = setup();
    c.cleared(50);
    await vi.advanceTimersByTimeAsync(10_000);
    expect({ starts: store.starts, timers: vi.getTimerCount() }).toEqual({ starts: 0, timers: 0 });
  });

  it("adds many small clears up to the threshold", async () => {
    const { store, done, c } = setup();
    for (let i = 0; i < 4; i++) c.cleared(30);
    await vi.advanceTimersByTimeAsync(1000);
    expect({ starts: store.starts, done }).toEqual({
      starts: 1,
      done: [{ ms: 0, clearedBytes: 120 }],
    });
  });

  it("runs once after idle", async () => {
    const { store, c } = setup();
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(999);
    const beforeIdle = store.starts;
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect({ beforeIdle, after: store.starts }).toEqual({ beforeIdle: 0, after: 1 });
  });

  it("used() postpones the run", async () => {
    const { store, c } = setup();
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(800);
    c.used();
    await vi.advanceTimersByTimeAsync(800);
    const postponed = store.starts;
    await vi.advanceTimersByTimeAsync(200);
    expect({ postponed, after: store.starts }).toEqual({ postponed: 0, after: 1 });
  });

  it("a clear during a run gives a second run and never overlaps", async () => {
    const first = deferred();
    const { store, done, c } = setup([() => first.promise]);
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(1000);
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(5000);
    const whileRunning = store.starts;
    first.resolve();
    await vi.advanceTimersByTimeAsync(1000);
    expect({ whileRunning, starts: store.starts, maxInFlight: store.maxInFlight }).toEqual({
      whileRunning: 1,
      starts: 2,
      maxInFlight: 1,
    });
    expect(done.map((d) => d.clearedBytes)).toEqual([100, 100]);
  });

  it("reports a failure, does not retry by itself, and a later clear retries", async () => {
    const err = new Error("disk");
    const { store, done, c } = setup([() => Promise.reject(err)]);
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(1000);
    const afterFailure = store.starts;
    await vi.advanceTimersByTimeAsync(10_000);
    c.cleared(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect({ afterFailure, starts: store.starts, done }).toEqual({
      afterFailure: 1,
      starts: 2,
      done: [
        { ms: 0, clearedBytes: 100, error: err },
        { ms: 0, clearedBytes: 101 },
      ],
    });
  });

  it("close waits for a run under way", async () => {
    const run = deferred();
    const { store, done, c } = setup([() => run.promise]);
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(1000);
    let closed = false;
    const finished = c.close().then(() => {
      closed = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    const closedWhileRunning = closed;
    run.resolve();
    await finished;
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(10_000);
    expect({ closedWhileRunning, closed, doneCount: done.length, starts: store.starts }).toEqual({
      closedWhileRunning: false,
      closed: true,
      doneCount: 1,
      starts: 1,
    });
  });

  it("close cancels a run that is still waiting", async () => {
    const { store, c } = setup();
    c.cleared(100);
    await c.close();
    c.used();
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(store.starts).toBe(0);
  });
});

describe("run", () => {
  it("waits for the run under way, and covers what was deleted before it", async () => {
    const first = deferred();
    const { store, c } = setup([() => first.promise]);
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(1000);
    const order: string[] = [];
    const cleanUp = c.run(async () => order.push("own"));
    c.cleared(100);
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual([]);
    first.resolve();
    await cleanUp;
    await vi.advanceTimersByTimeAsync(10_000);
    expect({ order, starts: store.starts }).toEqual({ order: ["own"], starts: 1 });
  });
});
