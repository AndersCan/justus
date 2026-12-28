import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import { deleteFromLightbox } from "./lightbox";
import { toast } from "./toast";
import { galleryActor, gallery } from "../machines/gallery-machine";
import { photoAdd, photoAddActor, wirePhotoAddToGallery } from "../machines/photo-add-machine";

wirePhotoAddToGallery(photoAddActor, galleryActor);
import type { Photo } from "@justus/core";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn(async () => true) }));
vi.mock("./toast", () => ({ toast: vi.fn(() => () => {}) }));

const photo = (id: string): Photo =>
  ({
    id,
    url: `blob:${id}`,
    name: id,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "m", name: "M" },
  }) as Photo;
const [a, b] = [photo("a"), photo("b")];

// Gallery starts a reload that only lands when `land()` is called.
async function reloadHeld() {
  hoisted.gateway.list.mockResolvedValueOnce([null, { photos: [a, b] }]);
  if (gallery.state() !== "photosNotLoaded") {
    await vi.waitFor(() =>
      expect(["showingPhotos", "couldNotRemovePhoto"]).toContain(gallery.state()),
    );
  }
  gallery.load();
  await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
  let land: () => void = () => {};
  hoisted.gateway.list.mockReturnValueOnce(
    new Promise((r) => (land = () => r([null, { photos: [a, b] }]))),
  );
  gallery.load();
  expect(gallery.state()).toBe("loadingPhotos");
  return () => land();
}
/** Ends the Undo window of the last delete toast: the album is told, unless Undo ran. */
const closeToast = async () => {
  vi.mocked(toast).mock.lastCall?.[1]?.onClose?.();
  // The album's answer must land before the next test loads the list.
  await vi.waitFor(() => expect(gallery.state()).not.toBe("removingPhoto"));
};
const queueAdd = () => {
  hoisted.gateway.add.mockResolvedValue([null, { photo: photo("c") }]);
  photoAdd.addMany([{ kind: "path", path: "/c.jpg", name: "c.jpg" }], undefined, "library");
};

describe("a delete confirmed during a reload, next to queued photos", () => {
  beforeEach(() => {
    vi.mocked(toast).mockClear();
    hoisted.gateway.remove.mockReset();
  });

  it("a failed delete still says so", async () => {
    const land = await reloadHeld();
    queueAdd();
    hoisted.gateway.remove.mockResolvedValue([new Error("nope"), null]);
    await deleteFromLightbox(b);
    await closeToast();
    land();
    await vi.waitFor(() => expect(gallery.state()).toBe("couldNotRemovePhoto"));
    await new Promise((r) => setTimeout(r, 50));
    expect(hoisted.gateway.remove).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Couldn't delete “b”. Try again.");
  });

  it("a delete that ran says Deleted", async () => {
    const land = await reloadHeld();
    queueAdd();
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox(b);
    await closeToast();
    land();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalled());
    await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
    await new Promise((r) => setTimeout(r, 50));
    expect(toast).toHaveBeenCalledWith("Deleted “b”.", expect.anything());
  });
});

describe("a delete confirmed during a reload, with a push meanwhile", () => {
  it("says Deleted when it ends in the extra reload", async () => {
    vi.mocked(toast).mockClear();
    hoisted.gateway.remove.mockReset();
    const land = await reloadHeld();
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox(b);
    await closeToast();
    gallery.load();
    hoisted.gateway.list.mockResolvedValue([null, { photos: [a] }]);
    land();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalled());
    await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
    await new Promise((r) => setTimeout(r, 50));
    expect(toast).toHaveBeenCalledWith("Deleted “b”.", expect.anything());
  });
});

describe("a delete confirmed during a reload, next to an upload", () => {
  it("a failed delete still reloads for the uploaded photo", async () => {
    hoisted.gateway.remove.mockReset();
    const land = await reloadHeld();
    hoisted.gateway.upload.mockResolvedValue([null, { id: "u1" }]);
    photoAdd.addMany([{ kind: "file", file: new File(["x"], "u.jpg") }], undefined, "library");
    await vi.waitFor(() => expect(hoisted.gateway.upload).toHaveBeenCalled());
    gallery.load();
    hoisted.gateway.remove.mockResolvedValue([new Error("nope"), null]);
    await deleteFromLightbox(b);
    await closeToast();
    const before = hoisted.gateway.list.mock.calls.length;
    land();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(hoisted.gateway.list.mock.calls.length).toBeGreaterThan(before);
  });
});

describe("a second delete while the first one is not done", () => {
  beforeEach(() => {
    vi.mocked(toast).mockClear();
    hoisted.gateway.remove.mockReset();
  });

  it("runs after one that waits for the list", async () => {
    const land = await reloadHeld();
    hoisted.gateway.remove.mockResolvedValue([null, undefined]);
    await deleteFromLightbox(b);
    await closeToast();
    await deleteFromLightbox(a);
    await closeToast();
    land();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledTimes(2));
    expect(hoisted.gateway.remove.mock.calls.map(([id]) => id)).toEqual(["b", "a"]);
  });

  it("runs after one that is being sent", async () => {
    (await reloadHeld())();
    await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
    let answer: () => void = () => {};
    hoisted.gateway.remove
      .mockReturnValueOnce(new Promise((resolve) => (answer = () => resolve([null, undefined]))))
      .mockResolvedValue([null, undefined]);
    await deleteFromLightbox(b);
    vi.mocked(toast).mock.lastCall?.[1]?.onClose?.();
    expect(gallery.state()).toBe("removingPhoto");
    await deleteFromLightbox(a);
    expect(toast).toHaveBeenLastCalledWith("Deleted “a”.", expect.anything());
    vi.mocked(toast).mock.lastCall?.[1]?.onClose?.();
    answer();
    await vi.waitFor(() => expect(hoisted.gateway.remove).toHaveBeenCalledTimes(2));
    expect(hoisted.gateway.remove.mock.calls.map(([id]) => id)).toEqual(["b", "a"]);
    await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
  });
});

describe("a delete confirmed during a reload that fails", () => {
  it("says it couldn't delete", async () => {
    vi.mocked(toast).mockClear();
    hoisted.gateway.remove.mockReset();
    hoisted.gateway.list.mockResolvedValueOnce([null, { photos: [a, b] }]);
    if (gallery.state() !== "photosNotLoaded") {
      await vi.waitFor(() =>
        expect(["showingPhotos", "couldNotRemovePhoto"]).toContain(gallery.state()),
      );
    }
    gallery.load();
    await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
    let fail: () => void = () => {};
    hoisted.gateway.list.mockReturnValueOnce(
      new Promise((r) => (fail = () => r([new Error("offline"), null]))),
    );
    gallery.load();
    expect(gallery.state()).toBe("loadingPhotos");
    await deleteFromLightbox(b);
    await closeToast();
    fail();
    await vi.waitFor(() => expect(gallery.state()).toBe("couldNotRemovePhoto"));
    await new Promise((r) => setTimeout(r, 50));
    expect(hoisted.gateway.remove).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Couldn't delete “b”. Try again.");
  });
});
