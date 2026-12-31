import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { type ActivityLog, NO_ACTIVITY } from "./activity-log";
import { createActivityRecorder, SAVE_MS, SETTLE_MS } from "./activity-recorder";

const BEN = "be".repeat(32);
const ADA = "ad".repeat(32);
const START = Date.UTC(2026, 11, 31, 12);
const BLOCK = { driveKey: "drive", peerKey: "ada's phone", bytes: 65_536 };

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});

afterEach(() => {
  vi.useRealTimers();
});

interface SetUpOptions {
  saved?: ActivityLog;
  owner?: string;
}

function setUp({ saved = NO_ACTIVITY, owner = BEN }: SetUpOptions = {}) {
  const world = {
    owner: owner === "" ? undefined : owner,
    people: new Map([[BLOCK.peerKey, ADA]]),
    isFull: false,
    changes: 0,
    asked: 0,
    saves: new Array<ActivityLog>(),
    errors: new Array<unknown>(),
  };
  const recorder = createActivityRecorder({
    kept: {
      load: () => world.saves.at(-1) ?? saved,
      save(log) {
        if (world.isFull) throw new Error("ENOSPC");
        world.saves.push(log);
      },
    },
    owner: () => world.owner,
    albumOf(driveKey) {
      world.asked += 1;
      return driveKey === BLOCK.driveKey ? "trip" : undefined;
    },
    personOf: (peerKey) => world.people.get(peerKey),
    changed() {
      world.changes += 1;
    },
    now: () => Date.now(),
    log: (event, facts) => void world.errors.push([event, facts]),
  });
  return { world, recorder };
}

function sentIn(log: ActivityLog | undefined) {
  return log?.days.map(({ sent }) => sent);
}

test("the blocks of one phone become one line, also when it is gone by then", () => {
  const { world, recorder } = setUp();
  recorder.start();
  recorder.blockSent(BLOCK);
  world.people.clear();
  recorder.blockSent(BLOCK);
  vi.advanceTimersByTime(SETTLE_MS);
  expect({ asked: world.asked, changes: world.changes }).toEqual({ asked: 1, changes: 1 });
  expect(recorder.read()?.latest).toEqual([
    { kind: "sent", album: "trip", person: ADA, bytes: 131_072, at: START + SETTLE_MS },
  ]);
});

test("a block of no album, or to nobody known yet, is not counted", () => {
  const { recorder } = setUp();
  recorder.start();
  recorder.blockSent({ ...BLOCK, driveKey: "other" });
  recorder.blockSent({ ...BLOCK, peerKey: "stranger" });
  expect(recorder.read()?.latest).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

test("a phone, and a computer that is nobody's, count nothing and write nothing", () => {
  const { world, recorder } = setUp({ owner: "" });
  recorder.start();
  recorder.blockSent(BLOCK);
  recorder.happened({ kind: "saved", album: "trip", count: 1 });
  vi.advanceTimersByTime(SAVE_MS);
  expect(recorder.read()).toBeUndefined();
  recorder.close();
  expect({ saves: world.saves, changes: world.changes }).toEqual({ saves: [], changes: 0 });
});

test("many blocks are one write a minute, and the rest is written at the end", () => {
  const { world, recorder } = setUp();
  recorder.start();
  world.saves.length = 0;
  for (let second = 0; second < 90; second += 1) {
    recorder.blockSent(BLOCK);
    vi.advanceTimersByTime(1000);
  }
  expect(world.saves).toHaveLength(1);
  recorder.close();
  expect(world.saves).toHaveLength(2);
  expect(sentIn(world.saves.at(-1))).toEqual([{ [ADA]: 90 * BLOCK.bytes }]);
  recorder.blockSent(BLOCK);
  expect(vi.getTimerCount()).toBe(0);
});

test("goes on counting after a restart", () => {
  const first = setUp();
  first.recorder.start();
  first.recorder.happened({ kind: "saved", album: "trip", count: 1 });
  first.recorder.close();
  const { recorder } = setUp({ saved: first.world.saves.at(-1) });
  recorder.start();
  recorder.happened({ kind: "saved", album: "trip", count: 1 });
  expect(recorder.read()).toMatchObject({ since: START, days: [{ saved: 2 }] });
});

test("once the person removed the computer nothing stays on the disk, and another person starts at nothing", () => {
  const { world, recorder } = setUp();
  recorder.start();
  recorder.happened({ kind: "saved", album: "trip", count: 1 });
  recorder.blockSent(BLOCK);
  world.owner = undefined;
  recorder.ownerMayHaveChanged();
  expect(world.saves.at(-1)).toEqual(NO_ACTIVITY);
  world.owner = ADA;
  recorder.ownerMayHaveChanged();
  expect(recorder.read()).toEqual({ ...NO_ACTIVITY, owner: ADA, since: START });
});

test("a full disk costs nothing but the file, which is written once there is room", () => {
  const { world, recorder } = setUp();
  world.isFull = true;
  recorder.start();
  recorder.happened({ kind: "saved", album: "trip", count: 1 });
  vi.advanceTimersByTime(SAVE_MS);
  expect(world.errors[0]).toEqual(["error", { where: "activity.save", err: "Error: ENOSPC" }]);
  expect(recorder.read()?.days[0]?.saved).toBe(1);
  world.isFull = false;
  recorder.close();
  expect(world.saves.at(-1)?.days[0]?.saved).toBe(1);
});
