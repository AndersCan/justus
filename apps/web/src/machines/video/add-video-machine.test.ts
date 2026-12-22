import { VirtualClock } from "@mantaq/core";
import { expect, test } from "vite-plus/test";
import {
  addVideoMachine,
  type AddVideoPort,
  type VideoQuality,
  type VideoReason,
  type VideoRef,
  type VideoSizes,
} from "./add-video-machine";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
};
type Out = { type: string; payload: unknown };
type CheckResult = { sizes: VideoSizes } | { reason: VideoReason };

/** A check that passes with only the default size, and one that also offers High. */
const PASS: CheckResult = { sizes: { default: 100 } };
const PASS_HIGH: CheckResult = { sizes: { default: 100, high: 300 } };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

/** Lets the machine react to a settled promise and run its next effect. */
function tick(): Promise<void> {
  return new Promise<void>((resolveTimer) => setTimeout(resolveTimer, 0));
}

/** The port with every call kept, so a test resolves each one by hand. */
function fakePort() {
  const check: { video: VideoRef; pending: Deferred<CheckResult> }[] = [];
  const shrink: {
    video: VideoRef;
    quality: VideoQuality;
    progress: (p: number) => void;
    pending: Deferred<{ file: string } | { reason: VideoReason }>;
  }[] = [];
  const save: { video: VideoRef; file: string; pending: Deferred<void> }[] = [];
  const cleanUp: { file: string | undefined; pending: Deferred<void> }[] = [];
  const port: AddVideoPort = {
    check: (video) => {
      const pending = deferred<CheckResult>();
      check.push({ video, pending });
      return pending.promise;
    },
    shrink: (options) => {
      const pending = deferred<{ file: string } | { reason: VideoReason }>();
      shrink.push({
        video: options.video,
        quality: options.quality,
        progress: options.progress,
        pending,
      });
      return pending.promise;
    },
    save: (video, file) => {
      const pending = deferred<void>();
      save.push({ video, file, pending });
      return pending.promise;
    },
    cleanUp: (file) => {
      const pending = deferred<void>();
      cleanUp.push({ file, pending });
      return pending.promise;
    },
  };
  return { port, calls: { check, shrink, save, cleanUp } };
}

/** A new machine with its fake port and a list of the outputs it emits. */
function harness() {
  const fake = fakePort();
  const actor = addVideoMachine.create({ clock: VirtualClock(), port: fake.port });
  const outputs: Out[] = [];
  actor.on("output", { fn: (e) => void outputs.push({ type: e.type, payload: e.payload }) });
  return { actor, calls: fake.calls, outputs };
}

type Actor = ReturnType<typeof harness>["actor"];

/** The state and queue a test asserts on as one object. */
interface ViewOfOptions {
  outputs: Out[];
}

function viewOf(actor: Actor, options: ViewOfOptions) {
  const context = actor.snapshot().context;
  return {
    state: actor.state.name,
    current: context.current,
    waiting: context.waiting,
    outcomes: context.outcomes,
    outputs: options.outputs,
  };
}

/** The last call a test recorded; fails the test when there is none. */
function last<T>(items: T[]): T {
  const item = items.at(-1);
  if (item === undefined) throw new Error("expected a recorded call");
  return item;
}

function videoRef(id: string): VideoRef {
  return { id, name: `${id}.mov` };
}

test("two videos are added one after the other", async () => {
  const { actor, calls, outputs } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: "a.tmp" });
  await tick();
  last(calls.save).pending.resolve();
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(actor.snapshot().context.current).toEqual(videoRef("b"));
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: "b.tmp" });
  await tick();
  last(calls.save).pending.resolve();
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [
      { id: "a", added: true },
      { id: "b", added: true },
    ],
    outputs: [
      { type: "VIDEO_ADDED", payload: { id: "a" } },
      { type: "VIDEO_ADDED", payload: { id: "b" } },
    ],
  });
  expect(calls.cleanUp.map((c) => c.file)).toEqual(["a.tmp", "b.tmp"]);
});

test.each<VideoReason>(["cannotRead", "soundLost", "tooLong", "tooBig", "noSpace"])(
  "a check refusal (%s) reaches videoNotAdded and the next video still runs",
  async (reason) => {
    const { actor, calls, outputs } = harness();
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
    await tick();
    last(calls.check).pending.resolve({ reason });
    await tick();
    last(calls.cleanUp).pending.resolve();
    await tick();
    expect(viewOf(actor, { outputs })).toEqual({
      state: "checking",
      current: videoRef("b"),
      waiting: [],
      outcomes: [{ id: "a", added: false, reason }],
      outputs: [{ type: "VIDEO_NOT_ADDED", payload: { id: "a", reason } }],
    });
  },
);

test("cancelling a waiting video takes it out of the queue", async () => {
  const { actor, outputs } = harness();
  actor.send({
    type: "VIDEOS_PICKED",
    payload: { videos: [videoRef("a"), videoRef("b"), videoRef("c")] },
  });
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "b" } });
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "checking",
    current: videoRef("a"),
    waiting: [videoRef("c")],
    outcomes: [{ id: "b", added: false, reason: "cancelled" }],
    outputs: [{ type: "VIDEO_NOT_ADDED", payload: { id: "b", reason: "cancelled" } }],
  });
});

test("cancelling while shrinking cleans up with no file and ignores a late shrink", async () => {
  const { actor, calls, outputs } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  await tick();
  expect(calls.cleanUp.map((c) => c.file)).toEqual([undefined]);
  last(calls.shrink).pending.resolve({ file: "late.tmp" });
  await tick();
  expect(calls.save).toEqual([]);
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [{ id: "a", added: false, reason: "cancelled" }],
    outputs: [{ type: "VIDEO_NOT_ADDED", payload: { id: "a", reason: "cancelled" } }],
  });
});

test("cancelling while saving cleans up the shrunk file and ignores a late save", async () => {
  const { actor, calls, outputs } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: "a.tmp" });
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  await tick();
  expect(calls.cleanUp.map((c) => c.file)).toEqual(["a.tmp"]);
  last(calls.save).pending.resolve();
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [{ id: "a", added: false, reason: "cancelled" }],
    outputs: [{ type: "VIDEO_NOT_ADDED", payload: { id: "a", reason: "cancelled" } }],
  });
});

test("cancelling after the save changes nothing", async () => {
  const { actor, calls, outputs } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: "a.tmp" });
  await tick();
  last(calls.save).pending.resolve();
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "cleaningUp",
    current: videoRef("a"),
    waiting: [videoRef("b")],
    outcomes: [{ id: "a", added: true }],
    outputs: [{ type: "VIDEO_ADDED", payload: { id: "a" } }],
  });
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(actor.snapshot().context.current).toEqual(videoRef("b"));
});

test("one interruption restarts the video from checking", async () => {
  const { actor, calls, outputs } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  actor.send({ type: "INTERRUPTED" });
  await tick();
  expect(actor.snapshot().context).toEqual({
    waiting: [],
    current: videoRef("a"),
    progress: 0,
    interruptions: 1,
    temp: undefined,
    quality: "default",
    sizes: { default: 100 },
    restarting: false,
    outcomes: [],
  });
  expect(calls.check).toHaveLength(2);
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: "a.tmp" });
  await tick();
  last(calls.save).pending.resolve();
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [{ id: "a", added: true }],
    outputs: [{ type: "VIDEO_ADDED", payload: { id: "a" } }],
  });
});

test("a second interruption stops the job; retry starts again and cancel is recorded", async () => {
  const { actor, calls, outputs } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  actor.send({ type: "INTERRUPTED" });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  actor.send({ type: "INTERRUPTED" });
  await tick();
  expect(actor.state.name).toBe("stopped");
  actor.send({ type: "RETRY_PRESSED" });
  await tick();
  expect({
    state: actor.state.name,
    interruptions: actor.snapshot().context.interruptions,
    checks: calls.check.length,
  }).toEqual({ state: "checking", interruptions: 0, checks: 3 });
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [{ id: "a", added: false, reason: "cancelled" }],
    outputs: [{ type: "VIDEO_NOT_ADDED", payload: { id: "a", reason: "cancelled" } }],
  });
});

test("cancelling a stopped video records cancelled", async () => {
  const { actor, calls, outputs } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  actor.send({ type: "INTERRUPTED" });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  actor.send({ type: "INTERRUPTED" });
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  await tick();
  expect({ state: actor.state.name, outputs }).toEqual({
    state: "cleaningUp",
    outputs: [{ type: "VIDEO_NOT_ADDED", payload: { id: "a", reason: "cancelled" } }],
  });
});

test("ADD_RIGHT_LOST empties the queue, cleans up the current one, and ignores a late result", async () => {
  const { actor, calls, outputs } = harness();
  actor.send({
    type: "VIDEOS_PICKED",
    payload: { videos: [videoRef("a"), videoRef("b"), videoRef("c")] },
  });
  await tick();
  actor.send({ type: "ADD_RIGHT_LOST" });
  await tick();
  expect({ state: actor.state.name, waiting: actor.snapshot().context.waiting, outputs }).toEqual({
    state: "cleaningUp",
    waiting: [],
    outputs: [
      { type: "VIDEO_NOT_ADDED", payload: { id: "b", reason: "addRightLost" } },
      { type: "VIDEO_NOT_ADDED", payload: { id: "c", reason: "addRightLost" } },
      { type: "VIDEO_NOT_ADDED", payload: { id: "a", reason: "addRightLost" } },
    ],
  });
  last(calls.check).pending.resolve(PASS);
  await tick();
  expect(calls.shrink).toEqual([]);
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [
      { id: "b", added: false, reason: "addRightLost" },
      { id: "c", added: false, reason: "addRightLost" },
      { id: "a", added: false, reason: "addRightLost" },
    ],
    outputs: [
      { type: "VIDEO_NOT_ADDED", payload: { id: "b", reason: "addRightLost" } },
      { type: "VIDEO_NOT_ADDED", payload: { id: "c", reason: "addRightLost" } },
      { type: "VIDEO_NOT_ADDED", payload: { id: "a", reason: "addRightLost" } },
    ],
  });
});

test("a marker found while nothingToAdd records the video as closed while adding", async () => {
  const { actor, outputs } = harness();
  actor.send({ type: "MARKER_FOUND", payload: { id: "x" } });
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [{ id: "x", added: false, reason: "closedWhileAdding" }],
    outputs: [{ type: "VIDEO_NOT_ADDED", payload: { id: "x", reason: "closedWhileAdding" } }],
  });
});

test("a marker found while busy takes a waiting video out and leaves the current one alone", async () => {
  const { actor, calls, outputs } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
  await tick();
  actor.send({ type: "MARKER_FOUND", payload: { id: "b" } });
  await tick();
  expect(viewOf(actor, { outputs })).toEqual({
    state: "checking",
    current: videoRef("a"),
    waiting: [],
    outcomes: [{ id: "b", added: false, reason: "closedWhileAdding" }],
    outputs: [{ type: "VIDEO_NOT_ADDED", payload: { id: "b", reason: "closedWhileAdding" } }],
  });
  expect(calls.check).toHaveLength(1);
});

test("picking while busy queues the videos behind the current one", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("b"), videoRef("c")] } });
  await tick();
  expect({
    state: actor.state.name,
    current: actor.snapshot().context.current,
    waiting: actor.snapshot().context.waiting,
    checks: calls.check.length,
  }).toEqual({
    state: "checking",
    current: videoRef("a"),
    waiting: [videoRef("b"), videoRef("c")],
    checks: 1,
  });
});

/** The live context of the machine. */
function contextOf(actor: Actor) {
  return actor.snapshot().context;
}

/** Picks videos a and b and lets the check of a finish with the given result. */
async function startFirst(result: CheckResult = PASS_HIGH) {
  const run = harness();
  run.actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
  await tick();
  last(run.calls.check).pending.resolve(result);
  await tick();
  return run;
}

interface PickOptions {
  id: string;
  quality: VideoQuality;
}

/** A quality pick from the person for the video with this id. */
function pick(actor: Actor, options: PickOptions) {
  actor.send({ type: "QUALITY_PICKED", payload: options });
}

/** Video a is switched to High while shrinking; the old run is cleaned up and the new shrink is pending. */
async function highShrinking() {
  const run = await startFirst();
  pick(run.actor, { id: "a", quality: "high" });
  await tick();
  last(run.calls.cleanUp).pending.resolve();
  await tick();
  return run;
}

test("a new video starts at default, also right after one was switched to high", async () => {
  const { actor, calls } = await highShrinking();
  const firstQuality = last(calls.shrink).quality;
  last(calls.shrink).pending.resolve({ file: "a2.tmp" });
  await tick();
  last(calls.save).pending.resolve();
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  last(calls.check).pending.resolve(PASS_HIGH);
  await tick();
  expect({
    firstQuality,
    current: contextOf(actor).current,
    quality: contextOf(actor).quality,
    shrinkQuality: last(calls.shrink).quality,
  }).toEqual({
    firstQuality: "high",
    current: videoRef("b"),
    quality: "default",
    shrinkQuality: "default",
  });
});

type Run = Awaited<ReturnType<typeof startFirst>>;

/** Each brings a run of video a from shrinking to the named state. */
const bringTo = {
  shrinking: async (run: Run) => {
    last(run.calls.shrink).progress(0.5);
    await tick();
  },
  saving: async (run: Run) => {
    last(run.calls.shrink).pending.resolve({ file: "a.tmp" });
    await tick();
  },
  stopped: async (run: Run) => {
    run.actor.send({ type: "INTERRUPTED" });
    await tick();
    last(run.calls.check).pending.resolve(PASS_HIGH);
    await tick();
    run.actor.send({ type: "INTERRUPTED" });
    await tick();
  },
};

test.each(["shrinking", "saving", "stopped"] as const)(
  "a quality switch while %s cleans up the old file, then shrinks the same video at the new quality",
  async (at) => {
    const run = await startFirst();
    await bringTo[at](run);
    pick(run.actor, { id: "a", quality: "high" });
    await tick();
    expect({
      state: run.actor.state.name,
      progress: contextOf(run.actor).progress,
      interruptions: contextOf(run.actor).interruptions,
      cleanUpFile: last(run.calls.cleanUp).file,
    }).toEqual({
      state: "cleaningUp",
      progress: 0,
      interruptions: 0,
      cleanUpFile: at === "saving" ? "a.tmp" : undefined,
    });
    last(run.calls.cleanUp).pending.resolve();
    await tick();
    expect({
      state: run.actor.state.name,
      current: contextOf(run.actor).current,
      quality: contextOf(run.actor).quality,
      waiting: contextOf(run.actor).waiting,
      outcomes: contextOf(run.actor).outcomes,
      outputs: run.outputs,
      shrink: { video: last(run.calls.shrink).video, quality: last(run.calls.shrink).quality },
    }).toEqual({
      state: "shrinking",
      current: videoRef("a"),
      quality: "high",
      waiting: [videoRef("b")],
      outcomes: [],
      outputs: [],
      shrink: { video: videoRef("a"), quality: "high" },
    });
  },
);

/** Each starts a run in which a quality pick is ignored. */
const ignoringRuns = {
  shrinking: () => startFirst(),
  "no High": () => startFirst(PASS),
  checking: async () => {
    const run = harness();
    run.actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
    await tick();
    return run;
  },
  "after save": async () => {
    const run = await startFirst();
    await bringTo.saving(run);
    last(run.calls.save).pending.resolve();
    await tick();
    return run;
  },
};

test.each([
  ["the same quality", "shrinking", "a", "default", "shrinking", 0],
  ["a video whose sizes have no High", "no High", "a", "high", "shrinking", 0],
  ["another video", "shrinking", "b", "high", "shrinking", 0],
  ["a check still running", "checking", "a", "high", "checking", 0],
  ["a save that already finished", "after save", "a", "high", "cleaningUp", 1],
] as const)(
  "a quality pick for %s is ignored",
  async (_name, setup, id, quality, state, cleanUps) => {
    const run = await ignoringRuns[setup]();
    pick(run.actor, { id: id, quality: quality });
    await tick();
    expect({
      state: run.actor.state.name,
      quality: contextOf(run.actor).quality,
      restarting: contextOf(run.actor).restarting,
      shrinks: run.calls.shrink.length,
      cleanUps: run.calls.cleanUp.length,
      outputs: run.outputs.map((o) => o.type),
    }).toEqual({
      state,
      quality: "default",
      restarting: false,
      shrinks: setup === "checking" ? 0 : 1,
      cleanUps,
      outputs: setup === "after save" ? ["VIDEO_ADDED"] : [],
    });
  },
);

test("another switch while restarting changes only the quality", async () => {
  const run = await highShrinking();
  pick(run.actor, { id: "a", quality: "default" });
  await tick();
  expect({
    state: run.actor.state.name,
    quality: contextOf(run.actor).quality,
    restarting: contextOf(run.actor).restarting,
    outputs: run.outputs,
  }).toEqual({ state: "cleaningUp", quality: "default", restarting: true, outputs: [] });
});

test("cancelling the restarting video records it cancelled and the next video starts", async () => {
  const { actor, calls, outputs } = await startFirst();
  pick(actor, { id: "a", quality: "high" });
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  await tick();
  expect({ state: actor.state.name, outputs }).toEqual({
    state: "cleaningUp",
    outputs: [{ type: "VIDEO_NOT_ADDED", payload: { id: "a", reason: "cancelled" } }],
  });
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect({
    state: actor.state.name,
    current: contextOf(actor).current,
    outcomes: contextOf(actor).outcomes,
    shrinks: calls.shrink.length,
  }).toEqual({
    state: "checking",
    current: videoRef("b"),
    outcomes: [{ id: "a", added: false, reason: "cancelled" }],
    shrinks: 1,
  });
});

test("ADD_RIGHT_LOST while restarting records the video and the queue as addRightLost", async () => {
  const { actor, calls, outputs } = await startFirst();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("c")] } });
  await tick();
  pick(actor, { id: "a", quality: "high" });
  await tick();
  actor.send({ type: "ADD_RIGHT_LOST" });
  await tick();
  expect(outputs).toEqual([
    { type: "VIDEO_NOT_ADDED", payload: { id: "b", reason: "addRightLost" } },
    { type: "VIDEO_NOT_ADDED", payload: { id: "c", reason: "addRightLost" } },
    { type: "VIDEO_NOT_ADDED", payload: { id: "a", reason: "addRightLost" } },
  ]);
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect({ state: actor.state.name, outcomes: contextOf(actor).outcomes }).toEqual({
    state: "nothingToAdd",
    outcomes: [
      { id: "b", added: false, reason: "addRightLost" },
      { id: "c", added: false, reason: "addRightLost" },
      { id: "a", added: false, reason: "addRightLost" },
    ],
  });
});

test("a late shrink of the abandoned run is ignored", async () => {
  const run = await startFirst();
  pick(run.actor, { id: "a", quality: "high" });
  await tick();
  last(run.calls.shrink).pending.resolve({ file: "old.tmp" });
  await tick();
  expect({ state: run.actor.state.name, saves: run.calls.save.length }).toEqual({
    state: "cleaningUp",
    saves: 0,
  });
  last(run.calls.cleanUp).pending.resolve();
  await tick();
  expect(run.calls.shrink.map((s) => s.quality)).toEqual(["default", "high"]);
  run.calls.shrink[0]?.pending.resolve({ file: "old.tmp" });
  await tick();
  expect({ state: run.actor.state.name, saves: run.calls.save.length }).toEqual({
    state: "shrinking",
    saves: 0,
  });
});

test("a late save of the abandoned run is ignored", async () => {
  const run = await startFirst();
  last(run.calls.shrink).pending.resolve({ file: "a.tmp" });
  await tick();
  pick(run.actor, { id: "a", quality: "high" });
  await tick();
  last(run.calls.save).pending.resolve();
  await tick();
  expect({
    state: run.actor.state.name,
    outputs: run.outputs,
    outcomes: contextOf(run.actor).outcomes,
  }).toEqual({
    state: "cleaningUp",
    outputs: [],
    outcomes: [],
  });
});

test("INTERRUPTED keeps High, and falls back to default when the new check offers no High", async () => {
  const kept = await highShrinking();
  kept.actor.send({ type: "INTERRUPTED" });
  await tick();
  expect({ state: kept.actor.state.name, quality: contextOf(kept.actor).quality }).toEqual({
    state: "checking",
    quality: "high",
  });
  last(kept.calls.check).pending.resolve(PASS_HIGH);
  await tick();
  expect(last(kept.calls.shrink).quality).toBe("high");

  const fallen = await highShrinking();
  fallen.actor.send({ type: "INTERRUPTED" });
  await tick();
  last(fallen.calls.check).pending.resolve(PASS);
  await tick();
  expect({
    quality: contextOf(fallen.actor).quality,
    shrink: last(fallen.calls.shrink).quality,
  }).toEqual({
    quality: "default",
    shrink: "default",
  });
});
