import { VirtualClock } from "@mantaq/core";
import { expect, test } from "vite-plus/test";
import {
  addVideoMachine,
  qualityOf,
  type AddVideoPort,
  type SaveOptions,
  type SaveResult,
  type ShrinkResult,
  type ShrunkVideo,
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
type CheckResult = { sizes: VideoSizes } | { reason: VideoReason };

/** A check that passes with only the default size, and one that also offers High. */
const PASS: CheckResult = { sizes: { original: 900, default: 100 } };
const PASS_HIGH: CheckResult = { sizes: { original: 900, default: 100, high: 300 } };

/** The shrunk copy with this file name, and its poster. */
function copyOf(path: string): ShrunkVideo {
  return { path, posterPath: `${path}.jpg` };
}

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
    signal: AbortSignal;
    pending: Deferred<ShrinkResult>;
  }[] = [];
  const save: (SaveOptions & { pending: Deferred<SaveResult> })[] = [];
  const cleanUp: { video: VideoRef; pending: Deferred<void> }[] = [];
  const port: AddVideoPort = {
    check: (video) => {
      const pending = deferred<CheckResult>();
      check.push({ video, pending });
      return pending.promise;
    },
    shrink: (options) => {
      const pending = deferred<ShrinkResult>();
      shrink.push({
        video: options.video,
        quality: options.quality,
        progress: options.progress,
        signal: options.signal,
        pending,
      });
      return pending.promise;
    },
    save: (options) => {
      const pending = deferred<SaveResult>();
      save.push({ ...options, pending });
      return pending.promise;
    },
    cleanUp: (video) => {
      const pending = deferred<void>();
      cleanUp.push({ video, pending });
      return pending.promise;
    },
  };
  return { port, calls: { check, shrink, save, cleanUp } };
}

/** A new machine with its fake port. */
function harness() {
  const fake = fakePort();
  const actor = addVideoMachine.create({ clock: VirtualClock(), port: fake.port });
  return { actor, calls: fake.calls };
}

type Actor = ReturnType<typeof harness>["actor"];

/** The state and queue a test asserts on as one object. */
function viewOf(actor: Actor) {
  const context = actor.snapshot().context;
  return {
    state: actor.state.name,
    current: context.current,
    waiting: context.waiting,
    outcomes: context.outcomes,
  };
}

/** The last call a test recorded; fails the test when there is none. */
function last<T>(items: T[]): T {
  const item = items.at(-1);
  if (item === undefined) throw new Error("expected a recorded call");
  return item;
}

function videoRef(id: string): VideoRef {
  return { id, name: `${id}.mov`, folderId: "home" };
}

/** This video once the person picked High for it. */
function inHigh(id: string): VideoRef {
  return { ...videoRef(id), quality: "high" };
}

test("two videos are added one after the other", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: copyOf("a.tmp") });
  await tick();
  last(calls.save).pending.resolve({ added: true });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(actor.snapshot().context.current).toEqual(videoRef("b"));
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: copyOf("b.tmp") });
  await tick();
  last(calls.save).pending.resolve({ added: true });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [
      { video: videoRef("a"), added: true },
      { video: videoRef("b"), added: true },
    ],
  });
  expect(calls.cleanUp.map((c) => c.video.id)).toEqual(["a", "b"]);
});

test.each<VideoReason>(["cannotRead", "soundLost", "tooBig", "noSpace", "alreadyThere"])(
  "a check refusal (%s) is the reason the video ends with, and the next video still runs",
  async (reason) => {
    const { actor, calls } = harness();
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
    await tick();
    last(calls.check).pending.resolve({ reason });
    await tick();
    last(calls.cleanUp).pending.resolve();
    await tick();
    expect(viewOf(actor)).toEqual({
      state: "checking",
      current: videoRef("b"),
      waiting: [],
      outcomes: [{ video: videoRef("a"), added: false, reason }],
    });
  },
);

test("cancelling a waiting video takes it out of the queue", async () => {
  const { actor } = harness();
  actor.send({
    type: "VIDEOS_PICKED",
    payload: { videos: [videoRef("a"), videoRef("b"), videoRef("c")] },
  });
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "b" } });
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "checking",
    current: videoRef("a"),
    waiting: [videoRef("c")],
    outcomes: [{ video: videoRef("b"), added: false, reason: "cancelled" }],
  });
});

test("cancelling while shrinking cleans up and ignores a late shrink", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  await tick();
  expect(calls.cleanUp).toHaveLength(1);
  last(calls.shrink).pending.resolve({ file: copyOf("late.tmp") });
  await tick();
  expect(calls.save).toEqual([]);
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [{ video: videoRef("a"), added: false, reason: "cancelled" }],
  });
});

test("cancelling while saving cleans up and ignores a late save", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: copyOf("a.tmp") });
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  await tick();
  expect(calls.cleanUp).toHaveLength(1);
  last(calls.save).pending.resolve({ added: true });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [{ video: videoRef("a"), added: false, reason: "cancelled" }],
  });
});

test("cancelling after the save changes nothing", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: copyOf("a.tmp") });
  await tick();
  last(calls.save).pending.resolve({ added: true });
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "cleaningUp",
    current: videoRef("a"),
    waiting: [videoRef("b")],
    outcomes: [{ video: videoRef("a"), added: true }],
  });
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(actor.snapshot().context.current).toEqual(videoRef("b"));
});

test("one interruption restarts the video from checking", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ interrupted: true });
  await tick();
  expect(actor.snapshot().context).toEqual({
    photosAdding: false,
    reading: [],
    waiting: [],
    current: videoRef("a"),
    progress: 0,
    interruptions: 1,
    copyRefused: false,
    temp: undefined,
    sizes: { original: 900, default: 100 },
    outcomes: [],
  });
  expect(calls.check).toHaveLength(2);
  last(calls.check).pending.resolve(PASS);
  await tick();
  last(calls.shrink).pending.resolve({ file: copyOf("a.tmp") });
  await tick();
  last(calls.save).pending.resolve({ added: true });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [{ video: videoRef("a"), added: true }],
  });
});

/** The queue by video id, for short whole-object checks. */
function queueOf(actor: Actor) {
  const { current, waiting, outcomes } = actor.snapshot().context;
  return {
    state: actor.state.name,
    current: current?.id,
    waiting: waiting.map((v) => v.id),
    ended: outcomes.map(({ video, reason = "added" }) => `${video.id}: ${reason}`),
  };
}

/** Answers the running video's check and shrink with "interrupted", twice. */
async function interruptTwice(calls: ReturnType<typeof harness>["calls"]) {
  for (const _ of [1, 2]) {
    last(calls.check).pending.resolve(PASS);
    await tick();
    last(calls.shrink).pending.resolve({ interrupted: true });
    await tick();
  }
}

test("a video interrupted twice ends with that reason and the next one starts", async () => {
  const { actor, calls } = harness();
  const [a, b] = [videoRef("a"), videoRef("b")];
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  await tick();
  await interruptTwice(calls);
  expect(actor.state.name).toBe("cleaningUp");
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "checking",
    current: b,
    waiting: [],
    outcomes: [{ video: a, added: false, reason: "interrupted" }],
  });
});

test("retry puts an interrupted video at the back of the queue with a fresh count", async () => {
  const { actor, calls } = harness();
  const [a, b] = [videoRef("a"), videoRef("b")];
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  await tick();
  await interruptTwice(calls);
  actor.send({ type: "RETRY_PRESSED", payload: { id: "a" } });
  expect(queueOf(actor)).toEqual({
    state: "cleaningUp",
    current: "a",
    waiting: ["b", "a"],
    ended: [],
  });
  last(calls.cleanUp).pending.resolve();
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "b" } });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect({ ...queueOf(actor), interruptions: actor.snapshot().context.interruptions }).toEqual({
    state: "checking",
    current: "a",
    waiting: [],
    ended: ["b: cancelled"],
    interruptions: 0,
  });
});

test("retry with nothing running starts the video at once; any other ended video stays ended", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  await interruptTwice(calls);
  last(calls.cleanUp).pending.resolve();
  await tick();
  actor.send({ type: "MARKER_FOUND", payload: { video: videoRef("old") } });
  actor.send({ type: "RETRY_PRESSED", payload: { id: "old" } });
  expect(queueOf(actor)).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    ended: ["a: interrupted", "old: closedWhileAdding"],
  });
  actor.send({ type: "RETRY_PRESSED", payload: { id: "a" } });
  expect(queueOf(actor)).toEqual({
    state: "checking",
    current: "a",
    waiting: [],
    ended: ["old: closedWhileAdding"],
  });
});

test("an interrupted video cannot be tried again once its album is lost", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  await interruptTwice(calls);
  last(calls.cleanUp).pending.resolve();
  await tick();
  actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "home" } });
  actor.send({ type: "RETRY_PRESSED", payload: { id: "a" } });
  expect(queueOf(actor)).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    ended: ["a: addRightLost"],
  });
});

test("videos wait while photos are added, can be cancelled, and start in picked order", async () => {
  const { actor, calls } = harness();
  const [a, b, c] = [videoRef("a"), videoRef("b"), videoRef("c")];
  actor.send({ type: "PHOTOS_STARTED" });
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [c] } });
  await tick();
  expect({ ...queueOf(actor), checks: calls.check.length }).toEqual({
    state: "waitingForPhotos",
    current: undefined,
    waiting: ["a", "b", "c"],
    ended: [],
    checks: 0,
  });
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  actor.send({ type: "PHOTOS_ENDED" });
  await tick();
  expect(queueOf(actor)).toEqual({
    state: "checking",
    current: "b",
    waiting: ["c"],
    ended: ["a: cancelled"],
  });
});

test("cancelling or losing the last held video leaves nothing to add", () => {
  const endings = [
    { event: { type: "CANCEL_PRESSED", payload: { id: "a" } }, reason: "cancelled" },
    { event: { type: "ADD_RIGHT_LOST", payload: { folderId: "home" } }, reason: "addRightLost" },
  ] as const;
  for (const { event, reason } of endings) {
    const { actor } = harness();
    actor.send({ type: "PHOTOS_STARTED" });
    actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
    actor.send(event);
    expect(queueOf(actor)).toEqual({
      state: "nothingToAdd",
      current: undefined,
      waiting: [],
      ended: [`a: ${reason}`],
    });
  }
});

test("photos added while a video runs hold back only the next one", async () => {
  const { actor, calls } = harness();
  const [a, b] = [videoRef("a"), videoRef("b")];
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  await tick();
  actor.send({ type: "PHOTOS_STARTED" });
  last(calls.check).pending.resolve(PASS);
  await tick();
  expect(actor.state.name).toBe("shrinking");
  last(calls.shrink).pending.resolve({ file: copyOf("a.tmp") });
  await tick();
  last(calls.save).pending.resolve({ added: true });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(queueOf(actor)).toEqual({
    state: "waitingForPhotos",
    current: undefined,
    waiting: ["b"],
    ended: ["a: added"],
  });
  actor.send({ type: "PHOTOS_ENDED" });
  expect(queueOf(actor)).toEqual({
    state: "checking",
    current: "b",
    waiting: [],
    ended: ["a: added"],
  });
});

test("ADD_RIGHT_LOST empties the queue, cleans up the current one, and ignores a late result", async () => {
  const { actor, calls } = harness();
  actor.send({
    type: "VIDEOS_PICKED",
    payload: { videos: [videoRef("a"), videoRef("b"), videoRef("c")] },
  });
  await tick();
  actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "home" } });
  await tick();
  expect(queueOf(actor)).toEqual({
    state: "cleaningUp",
    current: "a",
    waiting: [],
    ended: ["b: addRightLost", "c: addRightLost", "a: addRightLost"],
  });
  last(calls.check).pending.resolve(PASS);
  await tick();
  expect(calls.shrink).toEqual([]);
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [
      { video: videoRef("b"), added: false, reason: "addRightLost" },
      { video: videoRef("c"), added: false, reason: "addRightLost" },
      { video: videoRef("a"), added: false, reason: "addRightLost" },
    ],
  });
});

test("a marker found while nothingToAdd records the video as closed while adding", async () => {
  const { actor } = harness();
  actor.send({ type: "MARKER_FOUND", payload: { video: videoRef("x") } });
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    outcomes: [{ video: videoRef("x"), added: false, reason: "closedWhileAdding" }],
  });
});

test("a marker found while busy leaves the current and the waiting video alone", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), videoRef("b")] } });
  await tick();
  actor.send({ type: "MARKER_FOUND", payload: { video: videoRef("x") } });
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "checking",
    current: videoRef("a"),
    waiting: [videoRef("b")],
    outcomes: [{ video: videoRef("x"), added: false, reason: "closedWhileAdding" }],
  });
  expect(calls.check).toHaveLength(1);
});

test("dismissing closes one failed video and the current one goes on", async () => {
  const { actor } = harness();
  actor.send({ type: "MARKER_FOUND", payload: { video: videoRef("w") } });
  actor.send({ type: "MARKER_FOUND", payload: { video: videoRef("x") } });
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a")] } });
  await tick();
  actor.send({ type: "DISMISS_PRESSED", payload: { id: "x" } });
  await tick();
  expect(viewOf(actor)).toMatchObject({
    state: "checking",
    current: videoRef("a"),
    outcomes: [{ video: videoRef("w"), added: false, reason: "closedWhileAdding" }],
  });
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

/** Video a is switched to High while shrinking; the old run is cleaned up, it is checked again, and the new shrink is pending. */
async function highShrinking() {
  const run = await startFirst();
  pick(run.actor, { id: "a", quality: "high" });
  await tick();
  last(run.calls.cleanUp).pending.resolve();
  await tick();
  last(run.calls.check).pending.resolve(PASS_HIGH);
  await tick();
  return run;
}

test("a new video starts at default, also right after one was switched to high", async () => {
  const { actor, calls } = await highShrinking();
  const firstQuality = last(calls.shrink).quality;
  last(calls.shrink).pending.resolve({ file: copyOf("a2.tmp") });
  await tick();
  last(calls.save).pending.resolve({ added: true });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  last(calls.check).pending.resolve(PASS_HIGH);
  await tick();
  expect({
    firstQuality,
    current: contextOf(actor).current,
    quality: qualityOf(contextOf(actor).current),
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
    last(run.calls.shrink).pending.resolve({ file: copyOf("a.tmp") });
    await tick();
  },
};

test.each(["shrinking", "saving"] as const)(
  "a quality switch while %s puts the video first in the queue, and it starts again at the new quality",
  async (at) => {
    const run = await startFirst();
    await bringTo[at](run);
    pick(run.actor, { id: "a", quality: "high" });
    await tick();
    expect(queueOf(run.actor)).toEqual({
      state: "cleaningUp",
      current: "a",
      waiting: ["a", "b"],
      ended: [],
    });
    last(run.calls.cleanUp).pending.resolve();
    await tick();
    expect(contextOf(run.actor)).toMatchObject({ progress: 0, interruptions: 0, temp: undefined });
    last(run.calls.check).pending.resolve(PASS_HIGH);
    await tick();
    expect(queueOf(run.actor)).toEqual({
      state: "shrinking",
      current: "a",
      waiting: ["b"],
      ended: [],
    });
    expect(last(run.calls.shrink)).toMatchObject({ video: inHigh("a"), quality: "high" });
  },
);

test("a video switched to High while photos are added waits for them, still first", async () => {
  const { actor, calls } = await startFirst();
  actor.send({ type: "PHOTOS_STARTED" });
  pick(actor, { id: "a", quality: "high" });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(queueOf(actor)).toEqual({
    state: "waitingForPhotos",
    current: undefined,
    waiting: ["a", "b"],
    ended: [],
  });
  actor.send({ type: "PHOTOS_ENDED" });
  expect(contextOf(actor).current).toEqual(inHigh("a"));
});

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
    last(run.calls.save).pending.resolve({ added: true });
    await tick();
    return run;
  },
};

test.each([
  ["the same quality", "shrinking", "a", "default", "shrinking", 0],
  ["a video whose sizes have no High", "no High", "a", "high", "shrinking", 0],
  ["another video", "shrinking", "b", "high", "shrinking", 0],
  ["a save that already finished", "after save", "a", "high", "cleaningUp", 1],
] as const)(
  "a quality pick for %s is ignored",
  async (_name, setup, id, quality, state, cleanUps) => {
    const run = await ignoringRuns[setup]();
    pick(run.actor, { id, quality });
    await tick();
    expect({
      state: run.actor.state.name,
      quality: qualityOf(contextOf(run.actor).current),
      shrinks: run.calls.shrink.length,
      cleanUps: run.calls.cleanUp.length,
    }).toEqual({
      state,
      quality: "default",
      shrinks: 1,
      cleanUps,
    });
  },
);

test("another switch before it starts again changes only the quality", async () => {
  const { actor, calls } = await startFirst();
  pick(actor, { id: "a", quality: "high" });
  pick(actor, { id: "a", quality: "default" });
  await tick();
  expect(queueOf(actor)).toMatchObject({ state: "cleaningUp", waiting: ["a", "b"] });
  last(calls.cleanUp).pending.resolve();
  await tick();
  last(calls.check).pending.resolve(PASS_HIGH);
  await tick();
  expect(calls.shrink.map((shrink) => shrink.quality)).toEqual(["default", "default"]);
});

test("cancelling a switched video before it starts again ends it once, and the next video starts", async () => {
  const { actor, calls } = await startFirst();
  pick(actor, { id: "a", quality: "high" });
  await tick();
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  expect(queueOf(actor)).toEqual({
    state: "cleaningUp",
    current: "a",
    waiting: ["b"],
    ended: ["a: cancelled"],
  });
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect({ ...queueOf(actor), shrinks: calls.shrink.length }).toEqual({
    state: "checking",
    current: "b",
    waiting: [],
    ended: ["a: cancelled"],
    shrinks: 1,
  });
});

test("ADD_RIGHT_LOST before a switched video starts again ends it with the rest of the queue", async () => {
  const { actor, calls } = await startFirst();
  pick(actor, { id: "a", quality: "high" });
  await tick();
  actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "home" } });
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect(queueOf(actor)).toEqual({
    state: "nothingToAdd",
    current: undefined,
    waiting: [],
    ended: ["a: addRightLost", "b: addRightLost"],
  });
});

test("a late shrink of the abandoned run is ignored", async () => {
  const run = await startFirst();
  pick(run.actor, { id: "a", quality: "high" });
  await tick();
  last(run.calls.shrink).pending.resolve({ file: copyOf("old.tmp") });
  await tick();
  expect({ state: run.actor.state.name, saves: run.calls.save.length }).toEqual({
    state: "cleaningUp",
    saves: 0,
  });
  last(run.calls.cleanUp).pending.resolve();
  await tick();
  last(run.calls.check).pending.resolve(PASS_HIGH);
  await tick();
  expect(run.calls.shrink.map((s) => s.quality)).toEqual(["default", "high"]);
  run.calls.shrink[0]?.pending.resolve({ file: copyOf("old.tmp") });
  await tick();
  expect({ state: run.actor.state.name, saves: run.calls.save.length }).toEqual({
    state: "shrinking",
    saves: 0,
  });
});

test("a late save of the abandoned run is ignored", async () => {
  const run = await startFirst();
  last(run.calls.shrink).pending.resolve({ file: copyOf("a.tmp") });
  await tick();
  pick(run.actor, { id: "a", quality: "high" });
  await tick();
  last(run.calls.save).pending.resolve({ added: true });
  await tick();
  expect({
    state: run.actor.state.name,
    outcomes: contextOf(run.actor).outcomes,
  }).toEqual({
    state: "cleaningUp",
    outcomes: [],
  });
});

test("INTERRUPTED keeps High, and falls back to default when the new check offers no High", async () => {
  const kept = await highShrinking();
  last(kept.calls.shrink).pending.resolve({ interrupted: true });
  await tick();
  expect({
    state: kept.actor.state.name,
    quality: qualityOf(contextOf(kept.actor).current),
  }).toEqual({
    state: "checking",
    quality: "high",
  });
  last(kept.calls.check).pending.resolve(PASS_HIGH);
  await tick();
  expect(last(kept.calls.shrink).quality).toBe("high");

  const fallen = await highShrinking();
  last(fallen.calls.shrink).pending.resolve({ interrupted: true });
  await tick();
  last(fallen.calls.check).pending.resolve(PASS);
  await tick();
  expect({
    quality: qualityOf(contextOf(fallen.actor).current),
    shrink: last(fallen.calls.shrink).quality,
  }).toEqual({
    quality: "default",
    shrink: "default",
  });
});

test("retry shrinks a video in High again when it was in High", async () => {
  const { actor, calls } = await highShrinking();
  last(calls.shrink).pending.resolve({ interrupted: true });
  await tick();
  last(calls.check).pending.resolve(PASS_HIGH);
  await tick();
  last(calls.shrink).pending.resolve({ interrupted: true });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  const [ended] = contextOf(actor).outcomes;
  actor.send({ type: "RETRY_PRESSED", payload: { id: ended.video.id } });
  actor.send({ type: "CANCEL_PRESSED", payload: { id: "b" } });
  await tick();
  last(calls.cleanUp).pending.resolve();
  await tick();
  last(calls.check).pending.resolve(PASS_HIGH);
  await tick();
  expect({ id: last(calls.shrink).video.id, quality: last(calls.shrink).quality }).toEqual({
    id: ended.video.id,
    quality: "high",
  });
});

/** A video for another album than the other tests use. */
const elsewhere: VideoRef = { id: "e", name: "e.mov", folderId: "work" };

test("losing one album drops its waiting videos and leaves another album's video running", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [elsewhere, videoRef("a")] } });
  await tick();
  last(calls.check).pending.resolve(PASS);
  await tick();
  actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "home" } });
  await tick();
  expect(viewOf(actor)).toEqual({
    state: "shrinking",
    current: elsewhere,
    waiting: [],
    outcomes: [{ video: videoRef("a"), added: false, reason: "addRightLost" }],
  });
});

test("losing the current video's album cleans it up, then another album's video starts", async () => {
  const { actor, calls } = harness();
  actor.send({ type: "VIDEOS_PICKED", payload: { videos: [videoRef("a"), elsewhere] } });
  await tick();
  actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "home" } });
  await tick();
  expect(last(calls.cleanUp).video).toEqual(videoRef("a"));
  last(calls.cleanUp).pending.resolve();
  await tick();
  expect({ state: actor.state.name, current: contextOf(actor).current }).toEqual({
    state: "checking",
    current: elsewhere,
  });
});

test.each<VideoReason>(["noSpace", "alreadyThere"])(
  "a save refused with %s is recorded with that reason",
  async (reason) => {
    const run = await startFirst();
    await bringTo.saving(run);
    last(run.calls.save).pending.resolve({ reason });
    await tick();
    expect(contextOf(run.actor).outcomes).toEqual([{ video: videoRef("a"), added: false, reason }]);
  },
);

test("a save that throws is recorded as writeFailed", async () => {
  const run = await startFirst();
  await bringTo.saving(run);
  last(run.calls.save).pending.reject(new Error("disk"));
  await tick();
  expect(contextOf(run.actor).outcomes).toEqual([
    { video: videoRef("a"), added: false, reason: "writeFailed" },
  ]);
});

test("the save gets the poster and the chosen quality", async () => {
  const run = await highShrinking();
  last(run.calls.shrink).pending.resolve({ file: copyOf("a2.tmp") });
  await tick();
  const { video, file, quality } = last(run.calls.save);
  expect({ video, file, quality }).toEqual({
    video: inHigh("a"),
    file: { path: "a2.tmp", posterPath: "a2.tmp.jpg" },
    quality: "high",
  });
});

test.each(["shrinking", "saving"] as const)(
  "cancelling while %s aborts the running call before the cleanup starts",
  async (at) => {
    const run = await startFirst();
    await bringTo[at](run);
    const { signal } = at === "shrinking" ? last(run.calls.shrink) : last(run.calls.save);
    expect(signal.aborted).toBe(false);
    run.actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
    await tick();
    expect({ aborted: signal.aborted, cleaned: last(run.calls.cleanUp).video }).toEqual({
      aborted: true,
      cleaned: videoRef("a"),
    });
  },
);

test("progress that arrives after a cancel is ignored", async () => {
  const run = await startFirst();
  await bringTo.shrinking(run);
  run.actor.send({ type: "CANCEL_PRESSED", payload: { id: "a" } });
  last(run.calls.shrink).progress(0.9);
  await tick();
  expect(contextOf(run.actor).progress).toBe(0.5);
});

test("a switch while an interrupted video is checked again is kept for the next shrink", async () => {
  const run = await startFirst();
  last(run.calls.shrink).pending.resolve({ interrupted: true });
  await tick();
  pick(run.actor, { id: "a", quality: "high" });
  last(run.calls.check).pending.resolve(PASS_HIGH);
  await tick();
  expect(last(run.calls.shrink).quality).toBe("high");
});
