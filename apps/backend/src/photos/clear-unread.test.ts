import { describe, expect, it } from "vite-plus/test";
import { runClearUnread, type ClearUnreadIo } from "./clear-unread.ts";

interface FakeOptions {
  /** One answer per call; the last one repeats. */
  keepAnswers?: string[][];
  /** One answer per open call; the last one repeats. Undefined means the open succeeds. */
  openErrors?: Array<string | undefined>;
  /** One answer per clear call; the last one repeats. */
  clearAnswers?: boolean[];
  unread?: string[];
  /** Clock advance per wait. */
  waitMs?: number;
  /** Runs before each wait returns: lets a test remove the album mid-retry. */
  onWait?: (step: number) => void;
}

function nextOf<T>(answers: T[], step: number): T {
  return answers[Math.min(step, answers.length - 1)];
}

function fakeIo(options: FakeOptions = {}) {
  const calls = {
    settle: 0,
    wait: 0,
    forget: 0,
    clear: [] as string[],
    released: 0,
    open: [] as string[],
  };
  const logs: Array<{ event: string; fields: Record<string, unknown> }> = [];
  const clock = { now: 0 };
  const state = { listed: true, unread: [...(options.unread ?? ["old"])] };
  const keepAnswers = options.keepAnswers ?? [["new"]];
  const openErrors = options.openErrors ?? [undefined];
  const clearAnswers = options.clearAnswers ?? [true];
  let readKeepCount = 0;
  let openCount = 0;
  let clearCount = 0;
  const io: ClearUnreadIo<string> = {
    now: () => clock.now,
    async wait() {
      calls.wait++;
      clock.now += options.waitMs ?? 1_000;
      options.onWait?.(calls.wait);
    },
    log: (event, fields) => {
      logs.push({ event, fields });
    },
    listed: () => state.listed,
    unread: () => state.unread,
    forget() {
      calls.forget++;
      state.unread = [];
    },
    async settle() {
      calls.settle++;
    },
    async readKeep() {
      const answer = nextOf(keepAnswers, readKeepCount);
      readKeepCount++;
      return answer;
    },
    async open(key) {
      calls.open.push(key);
      const err = nextOf(openErrors, openCount);
      openCount++;
      return err === undefined ? [undefined, `drive:${key}`] : [new Error(err), undefined];
    },
    async clear(drive) {
      calls.clear.push(drive);
      const ok = nextOf(clearAnswers, clearCount);
      clearCount++;
      return ok;
    },
    release() {
      calls.released++;
    },
  };
  return { io, calls, logs, state };
}

const opts = { folder: "album", short: (key: string) => key.slice(0, 4), maxMs: 5_000 };

describe("runClearUnread", () => {
  it("clears the old drive once the new album lists its earlier drives, then forgets it", async () => {
    const fake = fakeIo({ keepAnswers: [["new"]] });
    await expect(runClearUnread(fake.io, opts)).resolves.toBe("cleared");
    expect(fake.calls.clear).toEqual(["drive:old"]);
    expect(fake.calls.released).toBe(1);
    expect(fake.calls.forget).toBe(1);
    expect(fake.calls.wait).toBe(0);
    expect(fake.logs).toEqual([]);
  });

  it("waits for the new drive's earlier list to replicate before clearing anything", async () => {
    const fake = fakeIo({ keepAnswers: [[], [], ["new"]] });
    await expect(runClearUnread(fake.io, opts)).resolves.toBe("cleared");
    expect(fake.calls.wait).toBe(2);
    expect(fake.calls.clear).toEqual(["drive:old"]);
    expect(fake.calls.forget).toBe(1);
  });

  it("retries a clear that failed on the next write of the new drive", async () => {
    const fake = fakeIo({ clearAnswers: [false, true] });
    await expect(runClearUnread(fake.io, opts)).resolves.toBe("cleared");
    expect(fake.calls.clear).toEqual(["drive:old", "drive:old"]);
    expect(fake.calls.wait).toBe(1);
    expect(fake.calls.forget).toBe(1);
  });

  it("logs a drive that cannot be opened and retries it on the next write", async () => {
    const fake = fakeIo({ openErrors: ["timed out", undefined] });
    await expect(runClearUnread(fake.io, opts)).resolves.toBe("cleared");
    expect(fake.logs).toEqual([
      {
        event: "clearUnread.openFailed",
        fields: { folder: "album", drive: "old", err: "timed out" },
      },
    ]);
    expect(fake.calls.wait).toBe(1);
    expect(fake.calls.clear).toEqual(["drive:old"]);
  });

  it("does not clear a drive the new album still lists", async () => {
    const fake = fakeIo({ unread: ["old", "kept"], keepAnswers: [["kept", "new"]] });
    await expect(runClearUnread(fake.io, opts)).resolves.toBe("cleared");
    expect(fake.calls.open).toEqual(["old"]);
    expect(fake.calls.clear).toEqual(["drive:old"]);
  });

  it("stops without forgetting when the album leaves before the clear completes", async () => {
    const fake = fakeIo({ clearAnswers: [true] });
    fake.io.listed = () => false;
    await expect(runClearUnread(fake.io, opts)).resolves.toBe("gone");
    expect(fake.calls.forget).toBe(0);
    expect(fake.logs).toEqual([
      { event: "clearUnread.gone", fields: { folder: "album", attempt: 1 } },
    ]);
  });

  it("clears nothing when the album leaves while the old drive opens", async () => {
    const fake = fakeIo();
    fake.io.open = async (key) => {
      fake.state.listed = false;
      return [undefined, `drive:${key}`];
    };
    await expect(runClearUnread(fake.io, opts)).resolves.toBe("gone");
    expect(fake.calls.clear).toEqual([]);
    expect(fake.calls.released).toBe(1);
    expect(fake.calls.forget).toBe(0);
  });

  it("opens only the drives that are left when it tries again", async () => {
    const fake = fakeIo({ unread: ["one", "two"], clearAnswers: [true, false, true] });
    await expect(runClearUnread(fake.io, opts)).resolves.toBe("cleared");
    expect(fake.calls.open).toEqual(["one", "two", "two"]);
    expect(fake.calls.forget).toBe(1);
  });

  it("stops when the album leaves while a retry is waiting", async () => {
    const fake = fakeIo({ clearAnswers: [false], onWait: () => (fake.state.listed = false) });
    await expect(runClearUnread(fake.io, opts)).resolves.toBe("gone");
    expect(fake.calls.wait).toBe(1);
    expect(fake.calls.forget).toBe(0);
    expect(fake.logs).toEqual([
      { event: "clearUnread.gone", fields: { folder: "album", attempt: 2 } },
    ]);
  });

  it("gives up after the time limit and logs what is left", async () => {
    const fake = fakeIo({ keepAnswers: [[]], waitMs: 2_000 });
    await expect(runClearUnread(fake.io, { ...opts, maxMs: 5_000 })).resolves.toBe("gaveUp");
    expect(fake.calls.forget).toBe(0);
    expect(fake.logs).toEqual([
      {
        event: "clearUnread.gaveUp",
        fields: { folder: "album", attempt: 4, outcome: "waiting", left: 1 },
      },
    ]);
  });
});
