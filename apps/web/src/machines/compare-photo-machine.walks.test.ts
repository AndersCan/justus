import { recordRuns } from "@mantaq/inspect/record";
import { expect, test, vi } from "vite-plus/test";
import type { ComparedPhoto } from "../compare-photo/load-pair";

vi.mock("../gateway", () => ({ gateway: {} }));
const { comparePhotoMachine } = await import("./compare-photo-machine");

const make = recordRuns(comparePhotoMachine);
const photo: ComparedPhoto = {
  original: { url: "data:original", bytes: 4_000_000, hasHdr: true, kind: "HEIC" },
  small: { url: "data:copy", bytes: 800_000, hasHdr: false, kind: "JPEG" },
};

test("a photo is picked, held to see the original, then the page is left", () => {
  const actor = make.create();
  actor.send({ type: "PICK_STARTED" });
  actor.send({ type: "PHOTO_LOADED", payload: { photo } });
  const first = actor.snapshot().context;
  actor.send({ type: "VERSION_SHOWN", payload: { isOriginal: true } });
  const held = actor.snapshot().context;
  actor.send({ type: "VERSION_SHOWN", payload: { isOriginal: false } });
  actor.send({ type: "PAGE_LEFT" });
  expect([first, held, actor.snapshot().context, actor.state.name]).toEqual([
    { photo, isOriginalShown: false },
    { photo, isOriginalShown: true },
    { isOriginalShown: false },
    "noPhotoPicked",
  ]);
});

test("the photo cannot be opened, and the next try closes the picker", () => {
  const actor = make.create();
  actor.send({ type: "PICK_STARTED" });
  actor.send({ type: "LOAD_FAILED" });
  const failed = actor.state.name;
  actor.send({ type: "PICK_STARTED" });
  actor.send({ type: "NOTHING_PICKED" });
  expect([failed, actor.state.name]).toEqual(["couldNotLoadPhoto", "noPhotoPicked"]);
});
