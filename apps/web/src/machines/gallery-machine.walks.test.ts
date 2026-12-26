import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { galleryMachine, galleryViewModel } from "./gallery-machine";

const make = recordRuns(galleryMachine);

const member = { key: "m", name: "M" };
const beach = {
  id: "p1",
  url: "blob:p1",
  name: "beach.jpg",
  mime: "image/jpeg",
  size: 1,
  addedAt: 0,
  member,
  folderId: "trip",
};
const picnic = { ...beach, id: "p2", url: "blob:p2", name: "picnic.jpg" };

test("Anna opens Trip and sees its photos", async () => {
  const actor = make.create();
  actor.send({ type: "LOAD" });
  actor.inject({ type: "PHOTOS_LOADED", payload: { photos: [beach, picnic] } });
  await actor.settled();
  const view = galleryViewModel(actor.snapshot(), null);
  expect(view.state).toBe("showingPhotos");
  expect(view.photos).toEqual([beach, picnic]);
});

test("Anna removes a photo and it is gone", async () => {
  const actor = make.create();
  actor.send({ type: "LOAD" });
  actor.inject({ type: "PHOTOS_LOADED", payload: { photos: [beach, picnic] } });
  await actor.settled();
  actor.send({ type: "REMOVE", payload: { id: beach.id, folderId: beach.folderId } });
  actor.inject({
    type: "REMOVED",
    payload: { id: beach.id, folderId: beach.folderId, alreadyGone: false },
  });
  await actor.settled();
  const view = galleryViewModel(actor.snapshot(), null);
  expect(view.state).toBe("showingPhotos");
  expect(view.photos).toEqual([picnic]);
});

test("Anna deletes a photo someone already deleted, and no Deleted message shows", async () => {
  const actor = make.create();
  const outputs: string[] = [];
  actor.on("output", { fn: (e) => void outputs.push(e.type) });
  actor.send({ type: "LOAD" });
  actor.inject({ type: "PHOTOS_LOADED", payload: { photos: [beach, picnic] } });
  await actor.settled();
  actor.send({ type: "REMOVE", payload: { id: beach.id, folderId: beach.folderId } });
  actor.inject({
    type: "REMOVED",
    payload: { id: beach.id, folderId: beach.folderId, alreadyGone: true },
  });
  await actor.settled();
  const view = galleryViewModel(actor.snapshot(), null);
  expect(view.state).toBe("showingPhotos");
  expect(view.photos).toEqual([picnic]);
  expect(outputs).toEqual([]);
});

test("Anna removes a photo, it fails, and the photo stays", async () => {
  const actor = make.create();
  actor.send({ type: "LOAD" });
  actor.inject({ type: "PHOTOS_LOADED", payload: { photos: [beach, picnic] } });
  await actor.settled();
  actor.send({ type: "REMOVE", payload: { id: beach.id, folderId: beach.folderId } });
  actor.inject({ type: "REMOVE_FAILED", payload: { message: "The album could not be reached" } });
  await actor.settled();
  const view = galleryViewModel(actor.snapshot(), null);
  expect(view.state).toBe("couldNotRemovePhoto");
  expect(view.photos).toEqual([beach, picnic]);
});

test("Anna deletes a photo and picks it again while Undo shows, and the photo stays", async () => {
  const actor = make.create();
  actor.send({ type: "LOAD" });
  actor.inject({ type: "PHOTOS_LOADED", payload: { photos: [beach, picnic] } });
  await actor.settled();
  const deleted = { id: beach.id, folderId: beach.folderId };
  actor.send({ type: "HOLD_REMOVE", payload: deleted });
  expect(galleryViewModel(actor.snapshot(), null).photos).toEqual([picnic]);
  actor.send({ type: "PHOTO_ADDED", payload: { item: deleted, photo: beach } });
  await actor.settled();
  const view = galleryViewModel(actor.snapshot(), null);
  expect(view.state).toBe("showingPhotos");
  expect(view.photos).toEqual([beach, picnic]);
});
