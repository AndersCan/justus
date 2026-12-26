import { VirtualClock } from "@mantaq/core";
import type { DownloadSpeed } from "@justus/core";
import { afterEach, expect, test, vi } from "vite-plus/test";
import {
  ARRIVED_EXPIRY_MS,
  ARRIVING_EXPIRY_MS,
  downloadSpeedMachine,
  shownSpeed,
  speedSeen,
} from "./download-speed-machine";

interface SpeedOptions {
  bytesPerSecond?: number;
}

function speed(isDone: boolean, options: SpeedOptions = {}): DownloadSpeed {
  const { bytesPerSecond = 1000 } = options;
  return { folderId: "f1", bytesPerSecond, from: [], isLocal: true, isDone };
}

function make() {
  const clock = VirtualClock();
  const actor = downloadSpeedMachine.create({ clock });
  return {
    clock,
    actor,
    push: (next: DownloadSpeed) => actor.send(speedSeen.create({ speed: next })),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

test("a live speed shows while photos arrive", () => {
  const { actor, push } = make();
  push(speed(false, { bytesPerSecond: 500 }));
  expect(shownSpeed(actor.snapshot())?.bytesPerSecond).toBe(500);
});

test("a newer live speed replaces the shown one and restarts the 5 s wait", () => {
  const { clock, actor, push } = make();
  push(speed(false, { bytesPerSecond: 500 }));
  clock.advance(4_000);
  push(speed(false, { bytesPerSecond: 900 }));
  clock.advance(4_000);
  expect(shownSpeed(actor.snapshot())?.bytesPerSecond).toBe(900);
  clock.advance(1_100);
  expect(shownSpeed(actor.snapshot())).toBeUndefined();
});

test("a done speed shows, then goes away after ten minutes", () => {
  const { clock, actor, push } = make();
  push(speed(true, { bytesPerSecond: 700 }));
  clock.advance(ARRIVED_EXPIRY_MS - 1_000);
  expect(shownSpeed(actor.snapshot())?.bytesPerSecond).toBe(700);
  clock.advance(1_000);
  expect(shownSpeed(actor.snapshot())).toBeUndefined();
});

test("a live speed after a done one shows again and expires after 5 s", () => {
  const { clock, actor, push } = make();
  push(speed(true, { bytesPerSecond: 700 }));
  clock.advance(10_000);
  push(speed(false, { bytesPerSecond: 300 }));
  expect(shownSpeed(actor.snapshot())?.bytesPerSecond).toBe(300);
  clock.advance(ARRIVING_EXPIRY_MS);
  expect(shownSpeed(actor.snapshot())).toBeUndefined();
});

test("the singleton-style create() with no clock expires a live speed after 5 s", () => {
  vi.useFakeTimers();
  const actor = downloadSpeedMachine.create();
  actor.send(speedSeen.create({ speed: speed(false) }));
  vi.advanceTimersByTime(ARRIVING_EXPIRY_MS - 1);
  expect(shownSpeed(actor.snapshot())).toBeDefined();
  vi.advanceTimersByTime(1);
  expect(shownSpeed(actor.snapshot())).toBeUndefined();
});
