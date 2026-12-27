import { MAX_PICK } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { sharePhotosMachine, type SharePhotosPort } from "./share-photos-machine";

const make = recordRuns(sharePhotosMachine);

const hytta = { folderId: "hytta" };
const shareOne = { type: "SHARE_NOW" as const, payload: { ...hytta, ids: ["lake"] } };

/** A promise the test settles by hand. */
function hold() {
  let resolveWith!: (name: string) => void;
  let rejectWith!: (error: Error) => void;
  const promise = new Promise<string>((resolvePromise, rejectPromise) => {
    resolveWith = resolvePromise;
    rejectWith = rejectPromise;
  });
  return { promise, resolve: resolveWith, reject: rejectWith };
}

interface PortScene {
  /** How each photo is written; by default it is named after its id. */
  copyOut?: (id: string) => Promise<string>;
  /** How the sheet opens; by default it does. */
  openSheet?: () => Promise<void>;
}

function setup(scene: PortScene = {}) {
  const copied: string[] = [];
  const batches: string[] = [];
  const sheets: { batch: string; names: string[] }[] = [];
  let made = 0;
  const port: SharePhotosPort = {
    copyOut(options) {
      copied.push(options.id);
      batches.push(options.batch);
      return scene.copyOut
        ? scene.copyOut(options.id)
        : Promise.resolve(`justus-${options.id}.jpg`);
    },
    openSheet(options) {
      sheets.push(options);
      return scene.openSheet ? scene.openSheet() : Promise.resolve();
    },
    newBatch() {
      made += 1;
      return `batch-${made}`;
    },
  };
  const actor = make.create({ port });
  const said: unknown[] = [];
  actor.on("output", { fn: (output) => "payload" in output && said.push(output.payload) });
  return { actor, copied, batches, sheets, said, port };
}

test("Maya's share writes her photos as files one at a time, in the order she picked them", async () => {
  let inFlight = 0;
  let peak = 0;
  const { actor, copied } = setup({
    copyOut: (id) =>
      new Promise((resolve) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        setTimeout(() => {
          inFlight -= 1;
          resolve(`justus-${id}.jpg`);
        }, 0);
      }),
  });
  actor.send({ type: "SHARE_NOW", payload: { ...hytta, ids: ["lake", "fire", "boat"] } });
  await actor.settled();
  expect(copied).toEqual(["lake", "fire", "boat"]);
  expect(peak).toBe(1);
});

test("Maya's three photos go to one share sheet, opened once with all three names", async () => {
  const { actor, sheets, batches } = setup();
  actor.send({ type: "SHARE_NOW", payload: { ...hytta, ids: ["lake", "fire", "boat"] } });
  await actor.settled();
  expect(sheets).toEqual([
    { batch: "batch-1", names: ["justus-lake.jpg", "justus-fire.jpg", "justus-boat.jpg"] },
  ]);
  expect(new Set(batches)).toEqual(new Set(["batch-1"]));
});

test("Maya's photos all fail to be written, so no share sheet opens and she is told why", async () => {
  const { actor, sheets, said } = setup({
    copyOut: () => Promise.reject(new Error("no space left")),
  });
  actor.send({ type: "SHARE_NOW", payload: { ...hytta, ids: ["lake", "fire"] } });
  await actor.settled();
  expect(sheets).toEqual([]);
  expect(said).toEqual([{ shared: 0, failures: ["no space left", "no space left"] }]);
  expect(actor.state.name).toBe("notSharing");
});

test("The share sheet refuses to open, and Maya is told the reason and that nothing was shared", async () => {
  const { actor, said } = setup({
    openSheet: () => Promise.reject(new Error("sheet unavailable")),
  });
  actor.send(shareOne);
  await actor.settled();
  expect(said).toEqual([{ shared: 0, failures: [], sheetError: "sheet unavailable" }]);
});

test("Maya's picked photos reach no share sheet, so they are still picked and she tries again", async () => {
  let tries = 0;
  const { actor, sheets, said } = setup({
    openSheet: () => {
      tries += 1;
      return tries === 1 ? Promise.reject(new Error("sheet unavailable")) : Promise.resolve();
    },
  });
  actor.send({ type: "START_PICKING", payload: hytta });
  for (const id of ["lake", "fire"]) actor.send({ type: "TOGGLE_PHOTO", payload: { id } });
  actor.send({ type: "SHARE_PICKED" });
  await actor.settled();
  expect(actor.state.name).toBe("pickingPhotos");
  actor.send({ type: "SHARE_PICKED" });
  await actor.settled();
  const names = ["justus-lake.jpg", "justus-fire.jpg"];
  expect({ state: actor.state.name, sheets, said }).toEqual({
    state: "notSharing",
    sheets: [
      { batch: "batch-1", names },
      { batch: "batch-2", names },
    ],
    said: [
      { shared: 0, failures: [], sheetError: "sheet unavailable" },
      { shared: 2, failures: [] },
    ],
  });
});

test("None of Maya's picked photos can be written, so they are still picked", async () => {
  const { actor, sheets } = setup({ copyOut: () => Promise.reject(new Error("no space left")) });
  actor.send({ type: "START_PICKING", payload: hytta });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "lake" } });
  actor.send({ type: "SHARE_PICKED" });
  await actor.settled();
  expect({ state: actor.state.name, ids: actor.snapshot().context.ids, sheets }).toEqual({
    state: "pickingPhotos",
    ids: ["lake"],
    sheets: [],
  });
});

test("One of Maya's picked photos cannot be written, so the rest are shared and the picking is over", async () => {
  const { actor, said } = setup({
    copyOut: (id) =>
      id === "fire" ? Promise.reject(new Error("timed out")) : Promise.resolve(`justus-${id}.jpg`),
  });
  actor.send({ type: "START_PICKING", payload: hytta });
  for (const id of ["lake", "fire"]) actor.send({ type: "TOGGLE_PHOTO", payload: { id } });
  actor.send({ type: "SHARE_PICKED" });
  await actor.settled();
  expect({ state: actor.state.name, said }).toEqual({
    state: "notSharing",
    said: [{ shared: 1, failures: ["timed out"] }],
  });
});

test("Maya cancels while her first file is being written: no more files are written, and nothing more is said or opened", async () => {
  const first = hold();
  const { actor, copied, sheets, said } = setup({
    copyOut: (id) => (id === "lake" ? first.promise : Promise.resolve(`justus-${id}.jpg`)),
  });
  actor.send({ type: "SHARE_NOW", payload: { ...hytta, ids: ["lake", "fire", "boat"] } });
  actor.send({ type: "CANCEL" });
  const stateAtCancel = actor.state.name;
  first.resolve("justus-lake.jpg");
  await actor.settled();
  expect({ stateAtCancel, state: actor.state.name, copied, sheets, said }).toEqual({
    stateAtCancel: "notSharing",
    state: "notSharing",
    copied: ["lake"],
    sheets: [],
    said: [],
  });
});

test("Maya starts a new share right after cancelling an old one, and the old file does not leak into it", async () => {
  const old = hold();
  const { actor, sheets, said } = setup({
    copyOut: (id) => (id === "lake" ? old.promise : Promise.resolve(`justus-${id}.jpg`)),
  });
  actor.send({ type: "SHARE_NOW", payload: { folderId: "hytta", ids: ["lake", "fire"] } });
  actor.send({ type: "CANCEL" });
  actor.send({ type: "SHARE_NOW", payload: { folderId: "family", ids: ["boat"] } });
  old.resolve("old-lake.jpg");
  await actor.settled();
  expect(sheets).toEqual([{ batch: "batch-2", names: ["justus-boat.jpg"] }]);
  expect(said).toEqual([{ shared: 1, failures: [] }]);
});

test("Maya picks the photos in an album, and a tap on one picks it or takes it back", async () => {
  const { actor, copied } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "lake" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "fire" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "boat" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "fire" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "fire" } });
  actor.send({ type: "SHARE_PICKED" });
  await actor.settled();
  expect(copied).toEqual(["lake", "boat", "fire"]);
});

test("Maya picks past the limit: the extra photo is ignored, and she can take one back to make room", async () => {
  const { actor, copied } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  for (let i = 0; i < MAX_PICK; i++) actor.send({ type: "TOGGLE_PHOTO", payload: { id: `p${i}` } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "extra" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "p0" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "extra" } });
  actor.send({ type: "SHARE_PICKED" });
  await actor.settled();
  const kept = Array.from({ length: MAX_PICK - 1 }, (_, i) => `p${i + 1}`);
  expect(copied).toEqual([...kept, "extra"]);
});

test("Maya deletes a picked photo from the album, and the rest of her picks keep their order", async () => {
  const { actor, copied } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  for (const id of ["lake", "fire", "boat"]) actor.send({ type: "TOGGLE_PHOTO", payload: { id } });
  actor.send({ type: "PHOTOS_GONE", payload: { ids: ["fire"] } });
  actor.send({ type: "SHARE_PICKED" });
  await actor.settled();
  expect(copied).toEqual(["lake", "boat"]);
});

test("Maya taps share with nothing picked, and nothing happens", async () => {
  const { actor, copied, sheets } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  actor.send({ type: "SHARE_PICKED" });
  await actor.settled();
  expect(actor.state.name).toBe("pickingPhotos");
  expect(copied).toEqual([]);
  expect(sheets).toEqual([]);
});

test("Maya shares from a photo's own page with no photos, and nothing happens", async () => {
  const { actor, copied } = setup();
  actor.send({ type: "SHARE_NOW", payload: { ...hytta, ids: [] } });
  await actor.settled();
  expect(actor.state.name).toBe("notSharing");
  expect(copied).toEqual([]);
});

test("Maya shares one photo from its own page, and the sheet opens with just that one", async () => {
  const { actor, copied, sheets, said } = setup();
  actor.send(shareOne);
  await actor.settled();
  expect(copied).toEqual(["lake"]);
  expect(sheets).toEqual([{ batch: "batch-1", names: ["justus-lake.jpg"] }]);
  expect(said).toEqual([{ shared: 1, failures: [] }]);
});

test("Maya leaves the album with photos picked, and a later share starts from nothing", async () => {
  const { actor, copied } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "lake" } });
  actor.send({ type: "CANCEL" });
  actor.send({ type: "START_PICKING", payload: { folderId: "family" } });
  actor.send({ type: "SHARE_PICKED" });
  await actor.settled();
  expect(actor.state.name).toBe("pickingPhotos");
  expect(copied).toEqual([]);
});

test("Maya taps a picking or album control while her files are being written, and nothing changes", async () => {
  const first = hold();
  const { actor, copied, sheets } = setup({
    copyOut: (id) => (id === "lake" ? first.promise : Promise.resolve(`justus-${id}.jpg`)),
  });
  actor.send(shareOne);
  actor.send({ type: "START_PICKING", payload: { folderId: "family" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "fire" } });
  actor.send({ type: "SHARE_NOW", payload: { folderId: "family", ids: ["boat"] } });
  expect(actor.state.name).toBe("preparingFiles");
  first.resolve("justus-lake.jpg");
  await actor.settled();
  expect(copied).toEqual(["lake"]);
  expect(sheets).toEqual([{ batch: "batch-1", names: ["justus-lake.jpg"] }]);
});
