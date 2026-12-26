import type { DownloadSpeed } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { createDownloadSpeed, type DownloadSpeedDeps } from "./download-speed";

type Task = { at: number; task: () => void; cancelled: boolean };
type Timed = { at: number; speed: DownloadSpeed };
interface SetupOptions {
  mayBeLocal?: boolean;
  sourceOf?: DownloadSpeedDeps["sourceOf"];
  /** Moves the phone's clock without time passing. */
  offsetMs?: () => number;
}
interface ArriveOptions {
  bytes: number;
  host?: string | undefined;
  folder?: string;
}

/** A meter on a fake clock. Albums are the first part of driveKey; "unknown" is not an album's file. */
function setup(setupOptions: SetupOptions = {}) {
  let now = 0;
  const tasks: Task[] = [];
  const sent: Timed[] = [];
  const meter = createDownloadSpeed({
    now: () => now + (setupOptions.offsetMs?.() ?? 0),
    schedule(task, delayMs) {
      const entry: Task = { at: now + delayMs, task, cancelled: false };
      tasks.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
    sourceOf:
      setupOptions.sourceOf ??
      ((arrival) =>
        arrival.driveKey.startsWith("unknown")
          ? undefined
          : { folderId: arrival.driveKey.split("/")[0] ?? "", memberKey: arrival.peerKey }),
    mayBeLocal: () => setupOptions.mayBeLocal ?? true,
    onSpeed: (speed) => sent.push({ at: now, speed }),
  });

  function takeDue(end: number): Task | undefined {
    let next: Task | undefined;
    for (const entry of tasks) {
      const isDue = !entry.cancelled && entry.at <= end;
      const isEarlier = next === undefined || entry.at < next.at;
      if (isDue && isEarlier) next = entry;
    }
    if (next) tasks.splice(tasks.indexOf(next), 1);
    return next;
  }

  function advance(durationMs: number): void {
    const end = now + durationMs;
    let due = takeDue(end);
    while (due) {
      now = due.at;
      due.task();
      due = takeDue(end);
    }
    now = end;
  }

  function arrive(peerKey: string, input: ArriveOptions): void {
    const folder = input.folder ?? "a";
    const host = "host" in input ? input.host : "192.168.1.5";
    meter.add({ driveKey: `${folder}/${peerKey}`, bytes: input.bytes, peerKey, host });
  }

  return { meter, sent, advance, arrive };
}

describe("createDownloadSpeed", () => {
  it("reports a steady run's live speed", () => {
    const harness = setup();
    for (let step = 0; step < 500; step++) {
      harness.arrive("p1", { bytes: 100_000 });
      harness.advance(10);
    }
    const expected: DownloadSpeed = {
      folderId: "a",
      bytesPerSecond: 10_000_000,
      from: ["p1"],
      isLocal: true,
      isDone: false,
    };
    expect(harness.sent.length).toBeGreaterThan(0);
    for (const { speed } of harness.sent) {
      // The first block arrives before any time has passed, so the number starts a little high.
      expect(speed).toEqual({ ...expected, bytesPerSecond: expect.closeTo(10_000_000, -6) });
    }
  });

  it("ends a burst with a done speed averaged over the run", () => {
    const harness = setup();
    for (let step = 0; step < 4; step++) {
      harness.arrive("p1", { bytes: 2_000_000 });
      harness.advance(100);
    }
    harness.advance(2600);
    const last = harness.sent.at(-1)?.speed;
    // 8 MB over the 300 ms from first to last byte
    expect(last).toEqual({
      folderId: "a",
      bytesPerSecond: 26_666_667,
      from: ["p1"],
      isLocal: true,
      isDone: true,
    });
  });

  it("sends nothing under 5 MB", () => {
    const harness = setup();
    harness.arrive("p1", { bytes: 4_900_000 });
    harness.advance(5000);
    expect(harness.sent).toEqual([]);
  });

  it("orders senders by bytes and marks the run not local when one sender is public", () => {
    const harness = setup();
    harness.arrive("alpha", { bytes: 3_000_000, host: "192.168.1.5" });
    harness.arrive("beta", { bytes: 7_000_000, host: "8.8.8.8" });
    harness.advance(1000);
    expect(harness.sent.length).toBeGreaterThan(0);
    for (const { speed } of harness.sent) {
      expect(speed.from).toEqual(["beta", "alpha"]);
      expect(speed.isLocal).toBe(false);
    }
  });

  it("is never local on mobile data", () => {
    const harness = setup({ mayBeLocal: false });
    harness.arrive("p1", { bytes: 5_000_000 });
    harness.advance(1000);
    expect(harness.sent.length).toBe(1);
    expect(harness.sent[0]?.speed.isLocal).toBe(false);
  });

  it("ignores files that are not an album's", () => {
    const harness = setup();
    harness.arrive("p1", { bytes: 5_000_000, folder: "unknown" });
    harness.advance(5000);
    expect(harness.sent).toEqual([]);
  });

  it("measures two albums at once", () => {
    const harness = setup();
    harness.arrive("p1", { bytes: 5_000_000, folder: "a" });
    harness.arrive("p2", { bytes: 5_000_000, folder: "b" });
    harness.advance(1000);
    const folders = harness.sent.map((timed) => timed.speed.folderId);
    folders.sort();
    expect(folders).toEqual(["a", "b"]);
  });

  it("starts a second run after a finished one", () => {
    const harness = setup();
    harness.arrive("p1", { bytes: 5_000_000 });
    harness.advance(5000);
    expect(harness.sent.some((timed) => timed.speed.isDone)).toBe(true);
    harness.arrive("p1", { bytes: 5_000_000 });
    harness.advance(1000);
    const last = harness.sent.at(-1)?.speed;
    expect(last?.isDone).toBe(false);
    expect(last?.folderId).toBe("a");
    expect(last?.bytesPerSecond).toBe(20_000_000);
  });

  it("sends at most one speed per album per second", () => {
    const harness = setup();
    for (let step = 0; step < 1000; step++) {
      harness.arrive("p1", { bytes: 10_000 });
      harness.advance(10);
    }
    expect(harness.sent.length).toBeGreaterThan(2);
    for (let index = 1; index < harness.sent.length; index++) {
      const gap = (harness.sent[index]?.at ?? 0) - (harness.sent[index - 1]?.at ?? 0);
      expect(gap).toBeGreaterThanOrEqual(1000);
    }
  });

  it("sends nothing after stop", () => {
    const harness = setup();
    harness.arrive("p1", { bytes: 5_000_000 });
    harness.meter.stop();
    harness.arrive("p1", { bytes: 5_000_000 });
    harness.advance(5000);
    expect(harness.sent).toEqual([]);
  });

  it("keeps its number while a run ends, so the end does not look slow", () => {
    const harness = setup();
    for (let step = 0; step < 50; step++) {
      harness.arrive("p1", { bytes: 1_000_000 });
      harness.advance(100);
    }
    const lastLive = harness.sent.at(-1)?.speed.bytesPerSecond ?? 0;
    harness.advance(5000);
    const speeds = harness.sent.map(({ speed }) => speed);
    expect(speeds.filter((speed) => speed.isDone)).toHaveLength(1);
    for (const speed of speeds) expect(speed.bytesPerSecond).toBeGreaterThan(lastLive * 0.9);
  });

  it("counts a drive once its album is set up", () => {
    let isJoined = false;
    const harness = setup({ sourceOf: () => (isJoined ? { folderId: "a" } : undefined) });
    harness.arrive("p1", { bytes: 5_000_000 });
    isJoined = true;
    harness.arrive("p1", { bytes: 5_000_000 });
    harness.advance(1000);
    expect(harness.sent.map(({ speed }) => speed.bytesPerSecond)).toEqual([20_000_000]);
  });

  it("is one sender when its member is learned late", () => {
    let memberKey: string | undefined;
    const harness = setup({
      sourceOf: () => (memberKey === undefined ? { folderId: "a" } : { folderId: "a", memberKey }),
    });
    harness.arrive("p1", { bytes: 5_000_000 });
    harness.advance(1000);
    memberKey = "ada";
    harness.arrive("p1", { bytes: 5_000_000 });
    harness.advance(5000);
    expect(harness.sent.map(({ speed }) => speed.from)).toEqual([["p1"], ["ada"], ["ada"]]);
  });

  it("does not count the wait for the other phone's next photo", () => {
    const harness = setup();
    for (let photo = 0; photo < 4; photo++) {
      for (let step = 0; step < 10; step++) {
        harness.arrive("p1", { bytes: 1_000_000 });
        harness.advance(50);
      }
      harness.advance(1500);
    }
    harness.advance(5000);
    // 40 MB in 36 steps of 50 ms and three waits, each counted as 200 ms: not the 7.9 s it took.
    const speeds = harness.sent.map(({ speed }) => speed.bytesPerSecond);
    expect(speeds.at(-1)).toBe(Math.round(40_000_000 / 2.4));
    for (const speed of speeds) expect(speed).toBeGreaterThan(10_000_000);
  });

  it("shows no wild number when the phone's clock is set back", () => {
    let offsetMs = 0;
    const harness = setup({ offsetMs: () => offsetMs });
    for (let step = 0; step < 100; step++) {
      if (step === 50) offsetMs = -60_000;
      harness.arrive("p1", { bytes: 1_000_000 });
      harness.advance(100);
    }
    harness.advance(5000);
    expect(harness.sent.at(-1)?.speed.isDone).toBe(true);
    for (const { speed } of harness.sent) expect(speed.bytesPerSecond).toBeLessThan(21_000_000);
  });
});
