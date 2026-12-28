import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { whenHeardOf } from "./heard-drive.ts";

let length: number;
let listeners: Set<() => void>;

const drive = {
  stats: () => ({ length, peers: 1 }),
  onChange(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  length = 0;
  listeners = new Set();
});

afterEach(() => {
  vi.useRealTimers();
});

it("waits until a drive that was just opened has something", async () => {
  const heard = whenHeardOf(drive, { timeoutMs: 5_000 });
  await vi.advanceTimersByTimeAsync(1_000);
  length = 4;
  for (const listener of listeners) listener();
  expect(await heard).toBe(true);
  expect(listeners.size).toBe(0);
});

it("does not wait for a drive that is here", async () => {
  length = 4;
  expect(await whenHeardOf(drive, { timeoutMs: 5_000 })).toBe(true);
  expect(listeners.size).toBe(0);
});

it("gives up when nobody has it", async () => {
  const heard = whenHeardOf(drive, { timeoutMs: 5_000 });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await heard).toBe(false);
  expect(listeners.size).toBe(0);
});
