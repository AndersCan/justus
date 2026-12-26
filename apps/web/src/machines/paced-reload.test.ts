import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { createPacedReload } from "./paced-reload";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function reload(isAdding: boolean) {
  const load = vi.fn<() => void>();
  return { load, list: createPacedReload({ load, isAdding: () => isAdding }) };
}

test("with nothing going in, every push reads the list", () => {
  const { load, list } = reload(false);
  for (let push = 0; push < 5; push++) list.changed();
  expect(load).toHaveBeenCalledTimes(5);
});

test("while photos go in, the first push reads at once and the rest share one read a second", () => {
  const { load, list } = reload(true);
  for (let push = 0; push < 30; push++) {
    list.changed();
    vi.advanceTimersByTime(100);
  }
  // Pushes over 3 seconds: at 0, 1, 2 and 3.
  expect(load).toHaveBeenCalledTimes(4);
});

test("the last push is never lost", () => {
  const { load, list } = reload(true);
  list.changed();
  list.changed();
  expect(load).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1000);
  expect(load).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(5000);
  expect(load).toHaveBeenCalledTimes(2);
});

test("when the photos are in, a waiting read runs at once and only once", () => {
  const { load, list } = reload(true);
  list.changed();
  list.changed();
  list.addEnded();
  expect(load).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(5000);
  list.addEnded();
  expect(load).toHaveBeenCalledTimes(2);
});
