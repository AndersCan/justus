import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { fullPhotoEvents, fullPhotoMachine } from "./full-photo-machine";

const make = recordRuns(fullPhotoMachine);

test("Anna opens Ben's photo, sees the small copy, then the full photo", () => {
  const actor = make.create();
  actor.send(fullPhotoEvents.photoOpened.create({ id: "beach", isHere: false }));
  actor.send(fullPhotoEvents.waited.create({ id: "beach" }));
  expect(actor.snapshot().path[0]).toBe("showingSmallCopy");
  actor.send(fullPhotoEvents.drawn.create({ id: "beach" }));
  expect(actor.snapshot().path[0]).toBe("full");
});

test("Ben's phone goes away, comes back, and the photo is asked for again", () => {
  const actor = make.create();
  actor.send(fullPhotoEvents.photoOpened.create({ id: "beach", isHere: false }));
  actor.send(fullPhotoEvents.requestLost.create({ id: "beach" }));
  expect(actor.snapshot().path[0]).toBe("requestFailed");
  actor.send(fullPhotoEvents.holderConnected.create());
  expect(actor.snapshot().path[0]).toBe("gettingFull");
  actor.send(fullPhotoEvents.closed.create());
  expect(actor.snapshot().path[0]).toBe("nothingOpen");
});

test("Ada opens Ben's HEIC photo, Eva's phone makes a JPEG of it, and it is full", () => {
  const actor = make.create();
  actor.send(fullPhotoEvents.photoOpened.create({ id: "beach", isHere: true }));
  actor.send(fullPhotoEvents.originalTold.create({ id: "beach", original: "waitingForFormat" }));
  expect(actor.snapshot().path[0]).toBe("waitingForFormat");
  actor.send(fullPhotoEvents.originalTold.create({ id: "beach" }));
  expect(actor.snapshot().path[0]).toBe("gettingFull");
  actor.send(fullPhotoEvents.drawn.create({ id: "beach" }));
  expect(actor.snapshot().path[0]).toBe("full");
});

test("Nobody connected can open the photo until Eva's phone comes on", () => {
  const actor = make.create();
  actor.send(
    fullPhotoEvents.photoOpened.create({ id: "beach", isHere: false, original: "nobodyCanOpen" }),
  );
  expect(actor.snapshot().path[0]).toBe("nobodyCanOpen");
  actor.send(fullPhotoEvents.originalTold.create({ id: "beach", original: "waitingForFormat" }));
  expect(actor.snapshot().path[0]).toBe("waitingForFormat");
});

test("Ada opens a photo she cleared while nobody has it, and it comes when Ben's phone is on", () => {
  const actor = make.create();
  actor.send(
    fullPhotoEvents.photoOpened.create({ id: "beach", isHere: false, original: "cleared" }),
  );
  expect(actor.snapshot().path[0]).toBe("gettingFull");
  actor.send(fullPhotoEvents.originalTold.create({ id: "beach", original: "nobodyHasIt" }));
  expect(actor.snapshot().path[0]).toBe("nobodyHasIt");
  actor.send(fullPhotoEvents.originalTold.create({ id: "beach", original: "fetching" }));
  expect(actor.snapshot()).toMatchObject({ path: ["gettingFull"], context: { retries: 1 } });
});

test("Ben's file is damaged, and it is never shown", () => {
  const actor = make.create();
  actor.send(fullPhotoEvents.photoOpened.create({ id: "beach", isHere: false }));
  actor.send(fullPhotoEvents.originalTold.create({ id: "cabin", original: "nobodyHasIt" }));
  expect(actor.snapshot().path[0]).toBe("gettingFull");
  actor.send(fullPhotoEvents.originalTold.create({ id: "beach", original: "cannotOpen" }));
  expect(actor.snapshot().path[0]).toBe("cannotOpen");
});
