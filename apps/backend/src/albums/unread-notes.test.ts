import { VirtualClock } from "@mantaq/core";
import { expect, it } from "vite-plus/test";
import { createUnreadNotes, type NotePlace } from "./unread-notes";

const NOTE: NotePlace = { kind: "left", albumId: "a", driveKey: "d" };

/** Notes whose looks end when the test says so. */
function slowNotes() {
  const clock = VirtualClock();
  const ends: (() => void)[] = [];
  const notes = createUnreadNotes({
    clock,
    look: () => new Promise<void>((resolve) => ends.push(resolve)),
  });
  async function endLook(): Promise<void> {
    ends.at(-1)?.();
    await Promise.resolve();
    await Promise.resolve();
  }
  return { clock, notes, looks: () => ends.length, endLook };
}

it("starts no second look while one runs", async () => {
  const { notes, looks, endLook } = slowNotes();
  notes.keep(NOTE);
  notes.lookNow();
  notes.lookNow();
  expect(looks()).toBe(1);
  await endLook();
  notes.lookNow();
  expect(looks()).toBe(2);
});

it("keeps the pauses growing when phones come and go", async () => {
  const { clock, notes, looks, endLook } = slowNotes();
  notes.keep(NOTE);
  clock.advance(30_000);
  expect(looks()).toBe(1);
  notes.keep(NOTE);
  await endLook();
  notes.lookNow();
  expect(looks()).toBe(2);
  notes.keep(NOTE);
  await endLook();
  clock.advance(59_000);
  expect(looks()).toBe(2);
  clock.advance(1_000);
  expect(looks()).toBe(3);
});

it("looks no more at a note that was read", () => {
  const { clock, notes, looks } = slowNotes();
  notes.keep(NOTE);
  notes.drop(NOTE);
  notes.lookNow();
  clock.advance(60_000);
  expect(looks()).toBe(0);
});
