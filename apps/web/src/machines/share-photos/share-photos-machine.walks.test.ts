import { MAX_PICK } from "@justus/core";
import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test, vi } from "vite-plus/test";
import {
  LONG_AFTER_MS,
  type PickedPhoto,
  sharePhotosMachine,
  type SharePhotosPort,
} from "./share-photos-machine";

const make = recordRuns(sharePhotosMachine);

const hytta = { folderId: "hytta", kind: undefined };
/** An Originals album: everybody in it can save every photo. */
const trip = { folderId: "trip", kind: "originals" as const };

function by(memberKey: string, ids: string[]): PickedPhoto[] {
  return ids.map((id) => ({ id, memberKey }));
}

const mayas = (...ids: string[]) => by("maya", ids);
const [lake] = mayas("lake");
const share = { type: "SHARE_PICKED" as const, payload: { aim: "share" as const } };
const save = { type: "SHARE_PICKED" as const, payload: { aim: "save" as const } };

function shareNow(folderId: string, photos: PickedPhoto[]) {
  return { type: "SHARE_NOW" as const, payload: { folderId, photos, aim: "share" as const } };
}

const shareOne = shareNow("hytta", mayas("lake"));

function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

const noSpace = { code: "FULL", message: "no space left" };
const noSheet = { code: "", message: "sheet unavailable" };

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
  /** How the files are saved; by default all of them are. */
  save?: () => Promise<number>;
}

function setup(scene: PortScene = {}) {
  const copied: string[] = [];
  const batches: string[] = [];
  const sheets: { batch: string; names: string[] }[] = [];
  const saves: { batch: string; names: string[] }[] = [];
  const cleared: string[] = [];
  const owners: string[] = [];
  let made = 0;
  const port: SharePhotosPort = {
    copyOut(options) {
      copied.push(options.id);
      owners.push(options.memberKey);
      batches.push(options.batch);
      return scene.copyOut
        ? scene.copyOut(options.id)
        : Promise.resolve(`justus-${options.id}.jpg`);
    },
    openSheet(options) {
      sheets.push(options);
      return scene.openSheet ? scene.openSheet() : Promise.resolve();
    },
    save(files) {
      saves.push(files);
      return scene.save ? scene.save() : Promise.resolve(files.names.length);
    },
    clear: (batch) => void cleared.push(batch),
    newBatch() {
      made += 1;
      return `batch-${made}`;
    },
  };
  const clock = VirtualClock();
  const actor = make.create({ clock, port });
  const said: unknown[] = [];
  actor.on("output", { fn: (output) => "payload" in output && said.push(output.payload) });
  return { actor, clock, copied, owners, batches, sheets, saves, cleared, said, port };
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
  actor.send(shareNow("hytta", mayas("lake", "fire", "boat")));
  await actor.settled();
  expect(copied).toEqual(["lake", "fire", "boat"]);
  expect(peak).toBe(1);
});

test("Maya's three photos go to one share sheet, opened once with all three names", async () => {
  const { actor, sheets, batches } = setup();
  actor.send(shareNow("hytta", mayas("lake", "fire", "boat")));
  await actor.settled();
  expect(sheets).toEqual([
    { batch: "batch-1", names: ["justus-lake.jpg", "justus-fire.jpg", "justus-boat.jpg"] },
  ]);
  expect(new Set(batches)).toEqual(new Set(["batch-1"]));
});

test("Maya's photos all fail to be written, so no share sheet opens and she is told why", async () => {
  const { actor, sheets, said } = setup({
    copyOut: () => Promise.reject(coded("FULL", "no space left")),
  });
  actor.send(shareNow("hytta", mayas("lake", "fire")));
  await actor.settled();
  expect(sheets).toEqual([]);
  const fromOwnPage = { folderId: "hytta", photos: mayas("lake", "fire") };
  expect(said).toEqual([{ aim: "share", sent: 0, failures: [noSpace, noSpace], fromOwnPage }]);
  expect(actor.state.name).toBe("notSharing");
});

test("The share sheet refuses to open, and Maya is told the reason and that nothing was shared", async () => {
  const { actor, said } = setup({
    openSheet: () => Promise.reject(new Error("sheet unavailable")),
  });
  actor.send(shareOne);
  await actor.settled();
  expect(said).toEqual([{ aim: "share", sent: 0, failures: [], lastError: noSheet }]);
});

test("Maya leaves the page while the share sheet opens, and the sheet keeps its files", async () => {
  const sheet = hold();
  const { actor, sheets, cleared, said } = setup({
    openSheet: () => sheet.promise.then(() => undefined),
  });
  actor.send(shareOne);
  await vi.waitFor(() => expect(sheets).toHaveLength(1));
  actor.send({ type: "CANCEL" });
  sheet.resolve("open");
  await actor.settled();
  expect({ state: actor.state.name, cleared, said }).toEqual({
    state: "notSharing",
    cleared: [],
    said: [],
  });
});

test.each(["stays", "leaves the page"])(
  "The share sheet does not open and Maya %s: its files are deleted",
  async (what) => {
    const sheet = hold();
    const { actor, sheets, cleared } = setup({
      openSheet: () => sheet.promise.then(() => undefined),
    });
    actor.send(shareOne);
    await vi.waitFor(() => expect(sheets).toHaveLength(1));
    if (what === "leaves the page") actor.send({ type: "CANCEL" });
    sheet.reject(new Error("sheet unavailable"));
    await vi.waitFor(() => expect(cleared).toEqual(["batch-1"]));
    await actor.settled();
    expect(actor.state.name).toBe("notSharing");
  },
);

test("Photos has no place for one of the files Ben saves, and he is told how many", async () => {
  const { actor, said } = setup({ save: () => Promise.resolve(1) });
  actor.send({ type: "START_PICKING", payload: trip });
  for (const payload of mayas("lake", "fire")) actor.send({ type: "TOGGLE_PHOTO", payload });
  actor.send(save);
  await actor.settled();
  expect(said).toEqual([{ aim: "save", sent: 1, failures: [], refused: 1 }]);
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
  for (const payload of mayas("lake", "fire")) actor.send({ type: "TOGGLE_PHOTO", payload });
  actor.send(share);
  await actor.settled();
  expect(actor.state.name).toBe("pickingPhotos");
  actor.send(share);
  await actor.settled();
  const names = ["justus-lake.jpg", "justus-fire.jpg"];
  expect({ state: actor.state.name, sheets, said }).toEqual({
    state: "notSharing",
    sheets: [
      { batch: "batch-1", names },
      { batch: "batch-2", names },
    ],
    said: [
      { aim: "share", sent: 0, failures: [], lastError: noSheet },
      { aim: "share", sent: 2, failures: [] },
    ],
  });
});

test("None of Maya's picked photos can be written, so they are still picked", async () => {
  const { actor, sheets } = setup({
    copyOut: () => Promise.reject(coded("FULL", "no space left")),
  });
  actor.send({ type: "START_PICKING", payload: hytta });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "lake", memberKey: "maya" } });
  actor.send(share);
  await actor.settled();
  expect({ state: actor.state.name, photos: actor.snapshot().context.photos, sheets }).toEqual({
    state: "pickingPhotos",
    photos: [lake],
    sheets: [],
  });
});

test("One of Maya's picked photos cannot be written, so the rest are shared and that one is still picked", async () => {
  const { actor, said } = setup({
    copyOut: (id) =>
      id === "fire" ? Promise.reject(new Error("timed out")) : Promise.resolve(`justus-${id}.jpg`),
  });
  actor.send({ type: "START_PICKING", payload: hytta });
  for (const payload of mayas("lake", "fire")) actor.send({ type: "TOGGLE_PHOTO", payload });
  actor.send(share);
  await actor.settled();
  const { photos } = actor.snapshot().context;
  expect({ state: actor.state.name, photos, said }).toEqual({
    state: "pickingPhotos",
    photos: mayas("fire"),
    said: [{ aim: "share", sent: 1, failures: [{ code: "", message: "timed out" }] }],
  });
});

test("Maya cancels while her first file is being written: no more files are written, and nothing more is said or opened", async () => {
  const first = hold();
  const { actor, copied, sheets, cleared, said } = setup({
    copyOut: (id) => (id === "lake" ? first.promise : Promise.resolve(`justus-${id}.jpg`)),
  });
  actor.send(shareNow("hytta", mayas("lake", "fire", "boat")));
  actor.send({ type: "CANCEL" });
  const stateAtCancel = actor.state.name;
  // At once, not when the file is done: it can still be coming from another phone.
  expect(cleared).toEqual(["batch-1"]);
  first.resolve("justus-lake.jpg");
  await actor.settled();
  expect({ stateAtCancel, state: actor.state.name, copied, sheets, said }).toEqual({
    stateAtCancel: "notSharing",
    state: "notSharing",
    copied: ["lake"],
    sheets: [],
    said: [],
  });
  expect(cleared).toEqual(["batch-1"]);
});

test("Maya starts a new share right after cancelling an old one, and the old file does not leak into it", async () => {
  const old = hold();
  const { actor, sheets, said } = setup({
    copyOut: (id) => (id === "lake" ? old.promise : Promise.resolve(`justus-${id}.jpg`)),
  });
  actor.send(shareNow("hytta", mayas("lake", "fire")));
  actor.send({ type: "CANCEL" });
  actor.send(shareNow("family", mayas("boat")));
  old.resolve("old-lake.jpg");
  await actor.settled();
  expect(sheets).toEqual([{ batch: "batch-2", names: ["justus-boat.jpg"] }]);
  expect(said).toEqual([{ aim: "share", sent: 1, failures: [] }]);
});

test("Maya picks the photos in an album, and a tap on one picks it or takes it back", async () => {
  const { actor, copied } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "lake", memberKey: "maya" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "fire", memberKey: "maya" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "boat", memberKey: "maya" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "fire", memberKey: "maya" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "fire", memberKey: "maya" } });
  actor.send(share);
  await actor.settled();
  expect(copied).toEqual(["lake", "boat", "fire"]);
});

test("Maya picks past the limit: the extra photo is ignored, and she can take one back to make room", async () => {
  const { actor, copied } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  const many = mayas(...Array.from({ length: MAX_PICK }, (_, i) => `p${i}`));
  for (const payload of many) actor.send({ type: "TOGGLE_PHOTO", payload });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "extra", memberKey: "maya" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "p0", memberKey: "maya" } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "extra", memberKey: "maya" } });
  actor.send(share);
  await actor.settled();
  const kept = Array.from({ length: MAX_PICK - 1 }, (_, i) => `p${i + 1}`);
  expect(copied).toEqual([...kept, "extra"]);
});

test("Maya deletes a picked photo from the album, and the rest of her picks keep their order", async () => {
  const { actor, copied } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  for (const payload of mayas("lake", "fire", "boat"))
    actor.send({ type: "TOGGLE_PHOTO", payload });
  actor.send({ type: "PHOTOS_GONE", payload: { photos: mayas("fire") } });
  actor.send(share);
  await actor.settled();
  expect(copied).toEqual(["lake", "boat"]);
});

test("Maya taps share with nothing picked, and nothing happens", async () => {
  const { actor, copied, sheets } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  actor.send(share);
  await actor.settled();
  expect(actor.state.name).toBe("pickingPhotos");
  expect(copied).toEqual([]);
  expect(sheets).toEqual([]);
});

test("Maya shares from a photo's own page with no photos, and nothing happens", async () => {
  const { actor, copied } = setup();
  actor.send(shareNow("hytta", mayas()));
  await actor.settled();
  expect(actor.state.name).toBe("notSharing");
  expect(copied).toEqual([]);
});

test("Maya shares one photo from its own page, and the sheet opens with just that one", async () => {
  const { actor, copied, sheets, saves, cleared, said } = setup();
  actor.send(shareOne);
  await actor.settled();
  expect(copied).toEqual(["lake"]);
  expect(sheets).toEqual([{ batch: "batch-1", names: ["justus-lake.jpg"] }]);
  // The app that was picked still reads the file.
  expect({ saves, cleared }).toEqual({ saves: [], cleared: [] });
  expect(said).toEqual([{ aim: "share", sent: 1, failures: [] }]);
});

test("Maya leaves the album with photos picked, and a later share starts from nothing", async () => {
  const { actor, copied } = setup();
  actor.send({ type: "START_PICKING", payload: hytta });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "lake", memberKey: "maya" } });
  actor.send({ type: "CANCEL" });
  actor.send({ type: "START_PICKING", payload: { folderId: "family", kind: undefined } });
  actor.send(share);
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
  actor.send({ type: "START_PICKING", payload: { folderId: "family", kind: undefined } });
  actor.send({ type: "TOGGLE_PHOTO", payload: { id: "fire", memberKey: "maya" } });
  actor.send(shareNow("family", mayas("boat")));
  expect(actor.state.name).toBe("preparingFiles");
  first.resolve("justus-lake.jpg");
  await actor.settled();
  expect(copied).toEqual(["lake"]);
  expect(sheets).toEqual([{ batch: "batch-1", names: ["justus-lake.jpg"] }]);
});

test("Ben saves two of Maya's originals: no share sheet opens, and the files made for it are deleted", async () => {
  const { actor, sheets, saves, cleared, said } = setup();
  actor.send({ type: "START_PICKING", payload: trip });
  for (const payload of mayas("lake", "fire")) actor.send({ type: "TOGGLE_PHOTO", payload });
  actor.send(save);
  await actor.settled();
  expect({ state: actor.state.name, sheets, saves, cleared, said }).toEqual({
    state: "notSharing",
    sheets: [],
    saves: [{ batch: "batch-1", names: ["justus-lake.jpg", "justus-fire.jpg"] }],
    cleared: ["batch-1"],
    said: [{ aim: "save", sent: 2, failures: [] }],
  });
});

test("No phone with one of the originals is connected, so Ben saves the other, is told, and saves that one later", async () => {
  const notHere = "justus.photos/original-not-here";
  let isConnected = false;
  const { actor, saves, said } = setup({
    copyOut: (id) =>
      id === "fire" && !isConnected
        ? Promise.reject(coded(notHere, "not here"))
        : Promise.resolve(`${id}.heic`),
  });
  actor.send({ type: "START_PICKING", payload: trip });
  for (const payload of mayas("fire", "lake")) actor.send({ type: "TOGGLE_PHOTO", payload });
  actor.send(save);
  await actor.settled();
  expect(saves).toEqual([{ batch: "batch-1", names: ["lake.heic"] }]);
  expect(said).toEqual([
    { aim: "save", sent: 1, failures: [{ code: notHere, message: "not here" }] },
  ]);
  isConnected = true;
  actor.send(save);
  await actor.settled();
  expect(saves[1]).toEqual({ batch: "batch-2", names: ["fire.heic"] });
  expect(actor.state.name).toBe("notSharing");
});

test("The phone does not let Justus add to Photos: nothing is saved, no file stays, and Ben's photos are still picked", async () => {
  const { actor, cleared, said } = setup({
    save: () => Promise.reject(coded("SAVE_NOT_ALLOWED", "denied")),
  });
  actor.send({ type: "START_PICKING", payload: trip });
  actor.send({ type: "TOGGLE_PHOTO", payload: lake });
  actor.send(save);
  await actor.settled();
  const { photos, kind } = actor.snapshot().context;
  expect({ state: actor.state.name, photos, kind, cleared, said }).toEqual({
    state: "pickingPhotos",
    photos: [lake],
    kind: "originals",
    cleared: ["batch-1"],
    said: [
      {
        aim: "save",
        sent: 0,
        failures: [],
        lastError: { code: "SAVE_NOT_ALLOWED", message: "denied" },
      },
    ],
  });
});

test("Two people's photos have the same id, and Ben picks both and takes one back", async () => {
  const { actor, copied, owners } = setup();
  const nils = { id: "lake", memberKey: "nils" };
  const ada = { id: "lake", memberKey: "ada" };
  actor.send({ type: "START_PICKING", payload: trip });
  for (const payload of [lake, nils, ada, lake]) actor.send({ type: "TOGGLE_PHOTO", payload });
  actor.send({ type: "PHOTOS_GONE", payload: { photos: [ada] } });
  actor.send(save);
  await actor.settled();
  expect({ copied, owners }).toEqual({ copied: ["lake"], owners: ["nils"] });
});

test("The original Ben saves has to come from another phone: that shows after half a second, and Ben cancels it", async () => {
  const { actor, clock, cleared, said } = setup({ copyOut: () => new Promise(() => {}) });
  actor.send(shareNow("trip", [lake]));
  clock.advance(LONG_AFTER_MS - 1);
  expect(actor.snapshot().context.isLong).toBe(false);
  clock.advance(1);
  expect(actor.snapshot().context.isLong).toBe(true);
  actor.send({ type: "CANCEL" });
  await actor.settled();
  expect({ isLong: actor.snapshot().context.isLong, cleared, said }).toEqual({
    isLong: false,
    cleared: ["batch-1"],
    said: [],
  });
});
