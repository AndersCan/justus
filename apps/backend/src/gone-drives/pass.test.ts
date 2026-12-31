/** The start's purge runs only when every saved album can be told from the ones put away, and one run at a time. */
import { expect, it } from "vite-plus/test";
import { oneRun, peopleUnknown, purgeBlocked } from "./pass.ts";

const held = { encrypted: true, keyHeld: true, damaged: false };
const plain = { encrypted: false, keyHeld: false, damaged: false };
const allRead = { droppedAtLoad: false };

it("runs with no albums, and with albums that are plain or whose key is held", () => {
  expect(purgeBlocked([], allRead)).toBe(false);
  expect(purgeBlocked([held, plain], allRead)).toBe(false);
});

it("does not run when one encrypted album has no key held", () => {
  expect(purgeBlocked([held, { ...held, keyHeld: false }], allRead)).toBe(true);
});

it("does not run when some key of an album is damaged, although another is held", () => {
  expect(purgeBlocked([{ ...held, damaged: true }], allRead)).toBe(true);
});

it("does not run when a saved album was dropped at load", () => {
  expect(purgeBlocked([held], { droppedAtLoad: true })).toBe(true);
});

it("skips a record whose people are not known, except one that never has them", () => {
  expect(peopleUnknown({ kind: "deletedByAdmin" })).toBe(true);
  expect(peopleUnknown({ kind: "deletedByAdmin", people: [] })).toBe(false);
  expect(peopleUnknown({ kind: "waitingForAdminToHearYouDeleted" })).toBe(false);
});

it("gives the run there is while it runs, and starts a new one after it ends", async () => {
  const ends: (() => void)[] = [];
  const run = oneRun(() => new Promise<void>((resolve) => ends.push(resolve)));
  const first = run();
  expect(run()).toBe(first);
  expect(ends).toHaveLength(1);
  ends[0]?.();
  await first;
  void run();
  expect(ends).toHaveLength(2);
});

it("starts a new run after one that failed", async () => {
  let runs = 0;
  const run = oneRun(() => {
    runs += 1;
    return Promise.reject(new Error("the disk does not answer"));
  });
  await expect(run()).rejects.toThrow("the disk does not answer");
  await expect(run()).rejects.toThrow("the disk does not answer");
  expect(runs).toBe(2);
});
