// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { batchOf as batchOfAlbum, photoAdd, photoAddActor } from "../machines/photo-add-machine";
import "./gallery";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
  addEnded: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../machines/shared-photos-machine", () => ({
  sharedPhotos: { addEnded: hoisted.addEnded },
}));

const photo = { id: "p1", name: "p1.jpg", folderId: "f1", url: "u", thumbUrl: "t", addedAt: 1 };
const fresh = { ...photo, id: "p2", name: "p2.jpg" };
const batchOf = (folderId = "f1") => batchOfAlbum(photoAddActor.snapshot(), folderId);

/** Holds the next add call until the returned function runs; it then answers one photo. */
function holdNextAdd(): () => void {
  let release: () => void = () => {};
  hoisted.gateway.add.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve([null, { ...fresh, id: "p5", name: "p5.jpg" }]);
      }),
  );
  return () => release();
}

afterEach(() => {
  for (const id of ["f1", "f2"]) photoAdd.dismiss(id);
});

describe("a shared batch tells the sharedPhotos machine when it ends", () => {
  test("a clean shared batch sends addEnded(0); a library batch sends nothing", async () => {
    hoisted.gateway.list.mockResolvedValue([null, { photos: [photo] }]);
    gallery.load();
    await vi.waitFor(() => expect(galleryActor.snapshot().path[0]).toBe("showingPhotos"));

    hoisted.gateway.add.mockResolvedValueOnce([null, fresh]);
    photoAdd.addMany([{ kind: "path", path: "/a.jpg", name: "a.jpg" }], "f1", "shared");
    await vi.waitFor(() => expect(hoisted.addEnded).toHaveBeenCalledWith(0));
    await vi.waitFor(() => expect(batchOf()).toBeUndefined());

    hoisted.addEnded.mockClear();
    hoisted.gateway.add.mockResolvedValueOnce([null, { ...fresh, id: "p3", name: "p3.jpg" }]);
    photoAdd.addMany([{ kind: "path", path: "/b.jpg", name: "b.jpg" }], "f1", "library");
    await vi.waitFor(() => expect(batchOf()).toBeUndefined());
    expect(hoisted.addEnded).not.toHaveBeenCalled();
  });

  test("a shared batch with a failure sends addEnded(1) and stays on the page", async () => {
    hoisted.addEnded.mockClear();
    hoisted.gateway.add.mockResolvedValueOnce([new Error("disk"), null]);
    photoAdd.addMany([{ kind: "path", path: "/c.jpg", name: "c.jpg" }], "f1", "shared");
    await vi.waitFor(() => expect(hoisted.addEnded).toHaveBeenCalledWith(1));
    expect(batchOf()?.failed.length).toBe(1);
  });

  test("a shared pick that joined a library batch still calls addEnded", async () => {
    hoisted.addEnded.mockClear();
    hoisted.gateway.add.mockReset();
    const release = holdNextAdd();
    photoAdd.addMany([{ kind: "path", path: "/s1.jpg", name: "s1.jpg" }], "f1", "library");
    await vi.waitFor(() => expect(hoisted.gateway.add).toHaveBeenCalledTimes(1));
    hoisted.gateway.add.mockResolvedValueOnce([null, { ...fresh, id: "p4", name: "p4.jpg" }]);
    photoAdd.addMany([{ kind: "path", path: "/s2.jpg", name: "s2.jpg" }], "f1", "shared");
    release();
    await vi.waitFor(() => expect(hoisted.addEnded).toHaveBeenCalledWith(0));
    await vi.waitFor(() => expect(batchOf()).toBeUndefined());
  });
});
