import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { P2pFields } from "../../p2p-log";
import { createSearchLoop, type SearchLoop, type Wanted } from "./search-loop";

const TOPIC = "aa11bb22cc33dd44";
const DRIVE = "ee55ff66aa77bb88";

interface SearchLoopHarness {
  loop: SearchLoop;
  looks: Array<{ topic: string; at: number }>;
  logs: Array<{ event: string; fields?: P2pFields }>;
  link: { online: boolean; joined: Set<string> };
}

function createSearchLoopHarness(): SearchLoopHarness {
  const looks: Array<{ topic: string; at: number }> = [];
  const logs: Array<{ event: string; fields?: P2pFields }> = [];
  const link = { online: true, joined: new Set([TOPIC]) };
  const loop = createSearchLoop({
    lookUp: (topic) => looks.push({ topic, at: Date.now() }),
    isJoined: (topic) => link.joined.has(topic),
    isOnline: () => link.online,
    log: (event, fields) => logs.push({ event, fields }),
  });
  return { loop, looks, logs, link };
}

interface CreateSearchLoopWantedOptions {
  hasPeer: boolean;
}

function createSearchLoopWanted(
  options: CreateSearchLoopWantedOptions = { hasPeer: false },
): Wanted {
  return { hasPeer: () => options.hasPeer, info: { drive: DRIVE } };
}

function createSearchLoopTimes(harness: SearchLoopHarness): number[] {
  return harness.looks.map((look) => look.at);
}

describe("createSearchLoop", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("looks up online at 500 ms, then along the full ladder, and gives up after the last step", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    vi.advanceTimersByTime(200_000);
    expect(createSearchLoopTimes(harness)).toEqual([
      500, 1500, 3500, 7500, 15500, 30500, 60500, 120500,
    ]);
    expect(harness.loop.timerCount()).toBe(0);
  });

  it("looks up offline at 500 ms, then 30 s and 60 s later, then gives up", () => {
    const harness = createSearchLoopHarness();
    harness.link.online = false;
    harness.loop.find(TOPIC, createSearchLoopWanted());
    vi.advanceTimersByTime(200_000);
    expect(createSearchLoopTimes(harness)).toEqual([500, 30_500, 90_500]);
    expect(harness.loop.timerCount()).toBe(0);
  });

  it("starts over from the first step when a searching topic is found again", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    vi.advanceTimersByTime(1000);
    harness.loop.find(TOPIC, createSearchLoopWanted());
    vi.advanceTimersByTime(3500);
    expect(createSearchLoopTimes(harness)).toEqual([500, 1500, 2500, 4500]);
  });

  it("starts over on a burst of two calls within 500 ms with one lookup 500 ms after the last", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    vi.advanceTimersByTime(100);
    harness.loop.startOver("network");
    vi.advanceTimersByTime(200);
    harness.loop.startOver("network");
    vi.advanceTimersByTime(500);
    expect(createSearchLoopTimes(harness)).toEqual([800]);
  });

  it("keeps a watched topic untouched by startOver", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted({ hasPeer: true }));
    vi.advanceTimersByTime(500);
    harness.loop.startOver("network");
    expect(harness.logs).toEqual([]);
    expect(harness.loop.timerCount()).toBe(1);
  });

  it("restarts a searching topic on the restart ladder after 500 ms", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    harness.loop.startOver("network");
    vi.advanceTimersByTime(200_000);
    expect(createSearchLoopTimes(harness)).toEqual([500, 15_500, 75_500]);
  });

  it("starts a given-up topic again on startOver", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    vi.advanceTimersByTime(120_500);
    harness.loop.startOver("network");
    vi.advanceTimersByTime(500);
    expect(createSearchLoopTimes(harness).at(-1)).toBe(121_000);
  });

  it("leaves a topic that is not joined alone on startOver", () => {
    const harness = createSearchLoopHarness();
    harness.link.joined.clear();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    vi.advanceTimersByTime(500);
    harness.loop.startOver("network");
    vi.advanceTimersByTime(200_000);
    expect(harness.looks).toEqual([]);
    expect(harness.logs.map((log) => log.event)).toEqual([]);
  });

  it("ends a search whose topic left, without a lookup, and keeps what was wanted for findAgain", () => {
    const harness = createSearchLoopHarness();
    harness.link.joined.clear();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    vi.advanceTimersByTime(500);
    expect(harness.loop.timerCount()).toBe(0);
    harness.link.joined.add(TOPIC);
    harness.loop.findAgain();
    vi.advanceTimersByTime(500);
    expect(createSearchLoopTimes(harness)).toEqual([1000]);
  });

  it("forget clears the timer of a known topic and does nothing for an unknown one", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    harness.loop.forget("ffffffffffffffff");
    expect(harness.loop.timerCount()).toBe(1);
    harness.loop.forget(TOPIC);
    vi.advanceTimersByTime(200_000);
    expect(harness.looks).toEqual([]);
  });

  it("findAgain starts a topic that gave up", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    vi.advanceTimersByTime(120_500);
    harness.loop.findAgain();
    vi.advanceTimersByTime(500);
    expect(createSearchLoopTimes(harness).at(-1)).toBe(121_000);
  });

  it("counts watched topics in timerCount", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted({ hasPeer: true }));
    harness.loop.find("bb22cc33dd44ee55", createSearchLoopWanted());
    expect(harness.loop.timerCount()).toBe(2);
  });

  it("looks up again after a watched topic loses its peer, then from the first step", () => {
    const harness = createSearchLoopHarness();
    const state = { hasPeer: true };
    harness.loop.find(TOPIC, createSearchLoopWanted(state));
    vi.advanceTimersByTime(500);
    expect(harness.looks).toEqual([]);
    state.hasPeer = false;
    vi.advanceTimersByTime(6000);
    expect(createSearchLoopTimes(harness)).toEqual([5500, 6500]);
  });

  it("stop clears every timer and later calls do nothing", () => {
    const harness = createSearchLoopHarness();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    harness.loop.stop();
    harness.loop.find(TOPIC, createSearchLoopWanted());
    harness.loop.startOver("network");
    harness.loop.findAgain();
    vi.advanceTimersByTime(200_000);
    expect(harness.looks).toEqual([]);
    expect(harness.loop.timerCount()).toBe(0);
  });

  it("logs each attempt with drive, topic, n and peers, then the giveup", () => {
    const harness = createSearchLoopHarness();
    harness.link.online = false;
    harness.loop.find(TOPIC, {
      hasPeer: () => false,
      info: { drive: DRIVE, peers: () => 3 },
    });
    vi.advanceTimersByTime(90_500);
    expect(harness.logs).toEqual([
      {
        event: "rediscover.attempt",
        fields: { drive: "ee55ff66", topic: "aa11bb22", n: 1, peers: 3 },
      },
      {
        event: "rediscover.attempt",
        fields: { drive: "ee55ff66", topic: "aa11bb22", n: 7, peers: 3 },
      },
      {
        event: "rediscover.attempt",
        fields: { drive: "ee55ff66", topic: "aa11bb22", n: 8, peers: 3 },
      },
      { event: "rediscover.giveup", fields: { drive: "ee55ff66", topic: "aa11bb22" } },
    ]);
  });

  it("logs one rediscover.restart with the reason and the count of topics started over", () => {
    const harness = createSearchLoopHarness();
    harness.link.joined.add("bb22cc33dd44ee55");
    harness.loop.find(TOPIC, createSearchLoopWanted());
    harness.loop.find("bb22cc33dd44ee55", createSearchLoopWanted());
    harness.logs.length = 0;
    harness.loop.startOver("network");
    expect(harness.logs).toEqual([
      { event: "rediscover.restart", fields: { reason: "network", topics: 2 } },
    ]);
  });

  it("logs no restart line when no topic was started over", () => {
    const harness = createSearchLoopHarness();
    harness.loop.startOver("network");
    expect(harness.logs).toEqual([]);
  });
});
