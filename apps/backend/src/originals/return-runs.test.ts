import { expect, it, vi } from "vite-plus/test";
import { createReturnRuns } from "./return-runs.ts";

/** Runs that each wait until `end` is called. */
function heldRuns() {
  const ends: (() => void)[] = [];
  const returned: object[] = [];
  const runs = createReturnRuns<object>({
    bringBack: () => new Promise((resolve) => ends.push(resolve)),
    onReturned: (album) => returned.push(album),
  });
  return { runs, ends, returned };
}

it("runs once more for the phones that connected during a run", async () => {
  const { runs, ends } = heldRuns();
  const album = {};
  const done = runs.start(album);
  await vi.waitFor(() => expect(ends).toHaveLength(1));
  await Promise.all([runs.start(album), runs.start(album)]);
  expect(ends).toHaveLength(1);
  ends[0]?.();
  await vi.waitFor(() => expect(ends).toHaveLength(2));
  ends[1]?.();
  await done;
  expect(ends).toHaveLength(2);
});

it("is returning until the first run after the return ends, also when another run was going", async () => {
  const { runs, ends, returned } = heldRuns();
  const album = {};
  const done = runs.start(album);
  await vi.waitFor(() => expect(ends).toHaveLength(1));
  expect(runs.isReturning(album)).toBe(false);
  await runs.start(album, { after: Promise.reject(new Error("cannot copy")) });
  await runs.start(album);
  expect(runs.isReturning(album)).toBe(true);
  ends[0]?.();
  await vi.waitFor(() => expect(ends).toHaveLength(2));
  expect(returned).toEqual([]);
  ends[1]?.();
  await done;
  expect(runs.isReturning(album)).toBe(false);
  expect(returned).toEqual([album]);
});
