import { expect, it } from "vite-plus/test";
import { keepWhenFull } from "./keep-when-full";

function keptOnDisk() {
  const disk = { value: "old", isFull: false, saves: 0 };
  const refusals: string[] = [];
  function save(value: string): void {
    if (disk.isFull) throw new Error("ENOSPC");
    disk.value = value;
    disk.saves += 1;
  }
  const kept = keepWhenFull<string>(
    { load: () => disk.value, save },
    { onRefused: ({ message }) => refusals.push(message) },
  );
  return { disk, kept, refusals };
}

it("saves a new value, and does not write the same one again", () => {
  const { disk, kept } = keptOnDisk();
  expect(kept.keep("new")).toBeUndefined();
  expect(kept.keep("new")).toBeUndefined();
  expect(disk).toMatchObject({ value: "new", saves: 1 });
});

it("a value the disk refused counts, and the next one is saved", () => {
  const { disk, kept, refusals } = keptOnDisk();
  disk.isFull = true;
  expect(kept.keep("new")?.message).toBe("ENOSPC");
  expect(refusals).toEqual(["ENOSPC"]);
  expect([kept.load(), kept.isSaved(), disk.value]).toEqual(["new", false, "old"]);

  disk.isFull = false;
  expect(kept.keep(kept.load())).toBeUndefined();
  expect([kept.load(), kept.isSaved(), disk.value]).toEqual(["new", true, "new"]);
});

it("a refused value that must be saved does not count", () => {
  const { disk, kept, refusals } = keptOnDisk();
  disk.isFull = true;
  expect(kept.keep("new", { mustSave: true })?.message).toBe("ENOSPC");
  expect(refusals).toEqual(["ENOSPC"]);
  expect([kept.load(), kept.isSaved()]).toEqual(["old", true]);

  kept.keep("newer");
  kept.keep("newest", { mustSave: true });
  expect([kept.load(), kept.isSaved()]).toEqual(["newer", false]);
});
