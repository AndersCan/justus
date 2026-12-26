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
