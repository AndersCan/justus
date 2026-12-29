import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { addVideoMachine, qualityOf } from "./add-video-machine";

const make = recordRuns(addVideoMachine);

const a = { id: "a", name: "first.mp4", folderId: "home" };
const b = { id: "b", name: "second.mp4", folderId: "home" };

const aCopy = { path: "a.tmp", posterPath: "a.jpg" };
const bCopy = { path: "b.tmp", posterPath: "b.jpg" };

/** The expected size of each choice, in bytes. */
const sizes = { original: 120_000_000, default: 20_000_000, high: 38_000_000 };

interface SentEvent {
  type: string;
  payload?: unknown;
}

/** Takes any event by name, so a walk can also send the results of the device work. */
interface EventSink {
  send(event: SentEvent): void;
}

function drive(actor: EventSink, event: SentEvent) {
  actor.send(event);
}

function snap(actor: ReturnType<typeof make.create>) {
  const c = actor.snapshot().context;
  return { state: actor.state.name, outcomes: c.outcomes };
}

test("Two videos are added, one after the other", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: aCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: bCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [
      { video: a, added: true },
      { video: b, added: true },
    ],
  });
});

test("One video would lose its sound, the next is still added", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  drive(actor, { type: "CHECK_FAILED", payload: { reason: "soundLost" } });
  drive(actor, { type: "CLEANED_UP" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: bCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [
      { video: a, added: false, reason: "soundLost" },
      { video: b, added: true },
    ],
  });
});

test("Cancelled while it is made smaller", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "PROGRESSED", payload: { progress: 0.5 } });
  drive(actor, { type: "CANCEL_PRESSED", payload: { id: "a" } });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [{ video: a, added: false, reason: "cancelled" }],
  });
});

test("Interrupted once, then added", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "INTERRUPTED" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: aCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [{ video: a, added: true }],
  });
});

test("Interrupted twice, then tried again", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "INTERRUPTED" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "INTERRUPTED" });
  drive(actor, { type: "CLEANED_UP" });
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [{ video: a, added: false, reason: "interrupted" }],
  });
  drive(actor, { type: "RETRY_PRESSED", payload: { id: "a" } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: aCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [{ video: a, added: true }],
  });
});

test("The person leaves the album while a video is added", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: aCopy } });
  drive(actor, { type: "ADD_RIGHT_LOST", payload: { folderId: "home" } });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [
      { video: b, added: false, reason: "addRightLost" },
      { video: a, added: false, reason: "addRightLost" },
    ],
  });
});

test("Justus was closed while a video was added", async () => {
  const actor = make.create();
  drive(actor, { type: "MARKER_FOUND", payload: { video: a } });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [{ video: a, added: false, reason: "closedWhileAdding" }],
  });
});

test("No space left on this phone", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a] } });
  drive(actor, { type: "CHECK_FAILED", payload: { reason: "noSpace" } });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [{ video: a, added: false, reason: "noSpace" }],
  });
});

test("The album refuses the video as picked, so it is made smaller after all", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: { ...aCopy, isCopy: true } } });
  drive(actor, { type: "COPY_REFUSED" });
  drive(actor, { type: "PROGRESSED", payload: { progress: 0.5 } });
  drive(actor, { type: "SHRUNK", payload: { file: aCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({ state: "nothingToAdd", outcomes: [{ video: a, added: true }] });
});

test("Switched to High while it is made smaller", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "PROGRESSED", payload: { progress: 0.4 } });
  drive(actor, { type: "QUALITY_PICKED", payload: { id: "a", quality: "high" } });
  drive(actor, { type: "CLEANED_UP" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: aCopy } });
  expect(qualityOf(actor.snapshot().context.current)).toBe("high");
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [{ video: { ...a, quality: "high" }, added: true }],
  });
});

test("Switched to High, and the next video starts with the default", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "QUALITY_PICKED", payload: { id: "a", quality: "high" } });
  drive(actor, { type: "CLEANED_UP" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: aCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  await actor.settled();
  expect({ ...snap(actor), quality: qualityOf(actor.snapshot().context.current) }).toEqual({
    state: "shrinking",
    outcomes: [{ video: { ...a, quality: "high" }, added: true }],
    quality: "default",
  });
});

test("Switched to High, then cancelled before it starts again", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "QUALITY_PICKED", payload: { id: "a", quality: "high" } });
  drive(actor, { type: "CANCEL_PRESSED", payload: { id: "a" } });
  drive(actor, { type: "CLEANED_UP" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  await actor.settled();
  expect({ ...snap(actor), current: actor.snapshot().context.current }).toEqual({
    state: "shrinking",
    outcomes: [{ video: { ...a, quality: "high" }, added: false, reason: "cancelled" }],
    current: b,
  });
});

test("No space left while the video is written to the album", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a] } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: aCopy } });
  drive(actor, { type: "SAVE_FAILED", payload: { reason: "noSpace" } });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [{ video: a, added: false, reason: "noSpace" }],
  });
});

test("Interrupted twice, and the next video is still added", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  for (const _ of [1, 2]) {
    drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
    drive(actor, { type: "INTERRUPTED" });
  }
  drive(actor, { type: "CLEANED_UP" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: bCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [
      { video: a, added: false, reason: "interrupted" },
      { video: b, added: true },
    ],
  });
});

test("Photos are added first; one of the two waiting videos is cancelled", async () => {
  const actor = make.create();
  drive(actor, { type: "PHOTOS_STARTED" });
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  expect(actor.state.name).toBe("waitingForPhotos");
  drive(actor, { type: "CANCEL_PRESSED", payload: { id: "a" } });
  drive(actor, { type: "PHOTOS_ENDED" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  drive(actor, { type: "SHRUNK", payload: { file: bCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect(snap(actor)).toEqual({
    state: "nothingToAdd",
    outcomes: [
      { video: a, added: false, reason: "cancelled" },
      { video: b, added: true },
    ],
  });
});

test("The person turns High on for the second of two videos while it waits: only that one is made in high quality", async () => {
  const actor = make.create();
  drive(actor, { type: "VIDEOS_PICKED", payload: { videos: [a, b] } });
  drive(actor, { type: "QUALITY_PICKED", payload: { id: "b", quality: "high" } });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  const qualityOfFirst = qualityOf(actor.snapshot().context.current);
  drive(actor, { type: "SHRUNK", payload: { file: aCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  drive(actor, { type: "CHECK_PASSED", payload: { sizes } });
  const qualityOfSecond = qualityOf(actor.snapshot().context.current);
  drive(actor, { type: "SHRUNK", payload: { file: bCopy } });
  drive(actor, { type: "SAVED" });
  drive(actor, { type: "CLEANED_UP" });
  await actor.settled();
  expect({ ...snap(actor), qualityOfFirst, qualityOfSecond }).toEqual({
    state: "nothingToAdd",
    outcomes: [
      { video: a, added: true },
      { video: { ...b, quality: "high" }, added: true },
    ],
    qualityOfFirst: "default",
    qualityOfSecond: "high",
  });
});
