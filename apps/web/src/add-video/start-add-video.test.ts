// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { folders, foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor, galleryViewModel } from "../machines/gallery-machine";
import type { AddVideo } from "./create-add-video";
import { startAddVideo } from "./start-add-video";
import { phoneClip } from "./testing-add-video";
import { videoRowsOf } from "./video-rows";

const mock = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn(), folders: vi.fn() },
  invoke: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway: mock.gateway, bus: { invoke: mock.invoke } }));

const beach = { id: "beach", name: "beach.mov", folderId: "trip", sha256: "sha-beach" };
const boat = { id: "boat", name: "boat.mov", folderId: "trip", sha256: "sha-boat" };

// The test page has no locks; here nothing else runs that would want one.
vi.spyOn(navigator, "locks", "get").mockReturnValue({
  request: vi.fn(() => new Promise(() => {})),
  query: vi.fn(),
});

let picks = 0;

/** Puts the file of `video` into Trip again. Answers how its row ended, or that it is being shrunk. */
async function pickAgain(addVideo: AddVideo, video: typeof beach) {
  const id = `pick-${++picks}`;
  addVideo.place({ folderId: "trip", items: [phoneClip(id, { sha256: video.sha256 })] });
  const row = () => videoRowsOf(addVideo.actor.snapshot()).find((each) => each.id === id);
  await vi.waitFor(() => expect(["shrinking", "notAdded"]).toContain(row()?.state));
  return row()?.reason ?? row()?.state;
}

const shown = () => galleryViewModel(galleryActor.snapshot(), null).photos.map((video) => video.id);

/** The app with videos switched on, and an album that holds two of them. */
async function start(): Promise<AddVideo> {
  mock.gateway.folders.mockResolvedValue([
    null,
    { folders: [{ id: "trip", name: "Trip", role: "owner" }], activeFolderId: "trip" },
  ]);
  mock.gateway.list.mockResolvedValue([null, { photos: [beach, boat] }]);
  folders.refresh();
  gallery.load();
  await vi.waitFor(() => expect(foldersActor.snapshot().context.folders).toHaveLength(1));
  await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
  const addVideo = startAddVideo({
    shell: "phone",
    album: { addVideo: vi.fn(), cancelAddVideo: vi.fn() },
    videos: "on",
  });
  if (!addVideo) {
    throw new Error("videos are switched off");
  }
  return addVideo;
}

beforeEach(() => {
  mock.gateway.remove.mockReset().mockResolvedValue([null, undefined]);
  // The shrink never ends: these tests stop at the check.
  mock.invoke.mockReset().mockReturnValue(new Promise(() => {}));
  for (const { id, folderId } of galleryActor.snapshot().context.heldRemoves) {
    gallery.undoRemove(id, folderId);
  }
});

test("a video picked again while its delete is held shows again, and the other delete stays", async () => {
  const addVideo = await start();
  gallery.holdRemove(beach.id, beach.folderId);
  gallery.holdRemove(boat.id, boat.folderId);
  expect(await pickAgain(addVideo, beach)).toBe("alreadyThere");
  expect(shown()).toEqual(["beach"]);
  expect(galleryActor.snapshot().context.heldRemoves).toEqual([{ id: "boat", folderId: "trip" }]);
});

test("a video picked again while its delete waits for the album's list is not deleted", async () => {
  const addVideo = await start();
  let land: (answer: [null, unknown]) => void = () => {};
  mock.gateway.list.mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
  gallery.load();
  gallery.holdRemove(beach.id, beach.folderId);
  gallery.remove(beach.id, beach.folderId);
  expect(await pickAgain(addVideo, beach)).toBe("alreadyThere");
  land([null, { photos: [beach, boat] }]);
  await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
  expect(shown()).toEqual(["beach", "boat"]);
  expect(mock.gateway.remove).not.toHaveBeenCalled();
});

test("a video picked again while its delete runs is added anew", async () => {
  const addVideo = await start();
  let finish: (answer: [null, undefined]) => void = () => {};
  mock.gateway.remove.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  gallery.holdRemove(beach.id, beach.folderId);
  gallery.remove(beach.id, beach.folderId);
  expect(await pickAgain(addVideo, beach)).toBe("shrinking");
  finish([null, undefined]);
  await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
  expect(shown()).toEqual(["boat"]);
});

test("a web view without private file storage starts no video job", () => {
  // The test page has none either.
  expect(navigator.storage).toBeUndefined();
  const addVideo = startAddVideo({
    shell: "browser",
    album: { addVideo: vi.fn(), cancelAddVideo: vi.fn() },
    videos: "on",
  });
  expect(addVideo).toBeUndefined();
});
