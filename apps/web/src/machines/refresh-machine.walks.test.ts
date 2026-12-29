import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { onOutput } from "@mantaq/sugar";
import { expect, test } from "vite-plus/test";
import type { Reply } from "./actor-utils";
import {
  LONGEST_REFRESH_MS,
  refreshAsked,
  refreshMachine,
  SHORTEST_REFRESH_MS,
} from "./refresh-machine";

const make = recordRuns(refreshMachine);

/** Lets queued promise work run; the spinner is still up, so `settled()` would wait on it. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Counts how often the refresh was asked to read everything again. */
function countingRefreshAll(outcome: (signal: AbortSignal) => Promise<Reply<unknown>>) {
  const counter = { calls: 0 };
  function refreshAll(signal: AbortSignal) {
    counter.calls += 1;
    return outcome(signal);
  }
  return { refreshAll, counter };
}

test("Maya pulls the page down, everything is read again, and the spinner goes", async () => {
  const clock = VirtualClock();
  const { refreshAll, counter } = countingRefreshAll(async () => [null, null]);
  const actor = make.create({ clock, refreshAll });
  const outputs: { type: string; payload: unknown }[] = [];
  onOutput(actor, (e) => outputs.push(e as any));

  actor.send(refreshAsked.create());
  expect(counter.calls).toBe(1);
  clock.advance(SHORTEST_REFRESH_MS - 1);
  await flush();
  expect(actor.snapshot().path[0]).toBe("refreshing");

  clock.advance(1);
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("resting");
  expect(outputs).toHaveLength(1);
  expect(outputs[0].type).toBe("REFRESH_ENDED");
  expect(outputs[0].payload).toEqual({ failed: false });
});

test("The album list cannot be read, and Maya is told", async () => {
  const clock = VirtualClock();
  const { refreshAll } = countingRefreshAll(async () => [new Error("offline"), null]);
  const actor = make.create({ clock, refreshAll });
  const outputs: { type: string; payload: unknown }[] = [];
  onOutput(actor, (e) => outputs.push(e as any));

  actor.send(refreshAsked.create());
  clock.advance(SHORTEST_REFRESH_MS);
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("resting");
  expect(outputs).toHaveLength(1);
  expect(outputs[0].type).toBe("REFRESH_ENDED");
  expect(outputs[0].payload).toEqual({ failed: true });
});

test("Maya pulls again while it is still refreshing, and nothing starts twice", async () => {
  const clock = VirtualClock();
  const { refreshAll, counter } = countingRefreshAll(async () => [null, null]);
  const actor = make.create({ clock, refreshAll });

  actor.send(refreshAsked.create());
  actor.send(refreshAsked.create());
  expect(actor.snapshot().path[0]).toBe("refreshing");
  expect(counter.calls).toBe(1);

  clock.advance(SHORTEST_REFRESH_MS);
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("resting");
  expect(counter.calls).toBe(1);
});

test("A slow read keeps the spinner until it is in, even after the shortest time", async () => {
  const clock = VirtualClock();
  let finish: (outcome: Reply<unknown>) => void = () => {};
  const { refreshAll } = countingRefreshAll(
    () =>
      new Promise<Reply<unknown>>((resolve) => {
        finish = resolve;
      }),
  );
  const actor = make.create({ clock, refreshAll });
  const outputs: { type: string; payload: unknown }[] = [];
  onOutput(actor, (e) => outputs.push(e as any));

  actor.send(refreshAsked.create());
  clock.advance(SHORTEST_REFRESH_MS * 3);
  await flush();
  expect(actor.snapshot().path[0]).toBe("refreshing");
  expect(outputs).toHaveLength(0);

  finish([null, null]);
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("resting");
  expect(outputs[0].payload).toEqual({ failed: false });
});

test("One list never answers: the spinner still goes, and Maya is told", async () => {
  const clock = VirtualClock();
  const signals: AbortSignal[] = [];
  const { refreshAll, counter } = countingRefreshAll((signal) => {
    signals.push(signal);
    // The first read never answers; the second one, after Maya pulls again, does.
    return signals.length === 1
      ? new Promise<Reply<unknown>>(() => {})
      : Promise.resolve([undefined, undefined]);
  });
  const actor = make.create({ clock, refreshAll });
  const outputs: { type: string; payload: unknown }[] = [];
  onOutput(actor, (e) => outputs.push(e as any));

  actor.send(refreshAsked.create());
  clock.advance(LONGEST_REFRESH_MS - 1);
  await flush();
  expect(actor.snapshot().path[0]).toBe("refreshing");

  clock.advance(1);
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("resting");
  expect(outputs).toHaveLength(1);
  expect(outputs[0].type).toBe("REFRESH_ENDED");
  expect(outputs[0].payload).toEqual({ failed: true });
  expect(signals[0].aborted).toBe(true);

  actor.send(refreshAsked.create());
  expect(actor.snapshot().path[0]).toBe("refreshing");
  expect(counter.calls).toBe(2);
  clock.advance(SHORTEST_REFRESH_MS);
  await actor.settled();
  expect(actor.snapshot().path[0]).toBe("resting");
  expect(outputs).toHaveLength(2);
  expect(outputs[1].payload).toEqual({ failed: false });
  expect(signals[1].aborted).toBe(true);
});
