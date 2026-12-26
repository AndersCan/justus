// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { gallery, galleryActor } from "../machines/gallery-machine";
import { batchOf as batchOfAlbum, photoAdd, photoAddActor } from "../machines/photo-add-machine";
import { open } from "../machines/router-machine";
import "./gallery";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
  toast: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));
vi.mock("./toast", () => ({ toast: hoisted.toast }));

const photo = { id: "p1", name: "p1.jpg", folderId: "f1", url: "u", thumbUrl: "t", addedAt: 1 };
const batchOf = (folderId = "f1") => batchOfAlbum(photoAddActor.snapshot(), folderId);
const paths = (n: number, tag: string) =>
  Array.from({ length: n }, (_, i) => ({
    kind: "path" as const,
    path: `/${tag}${i}.jpg`,
    name: `${tag}${i}.jpg`,
  }));

/** Holds the next add call until the returned function runs; it then answers one photo of `folderId`. */
function holdNextAdd(folderId = "f1"): () => void {
  let release: () => void = () => {};
  hoisted.gateway.add.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve([null, { ...photo, id: `h${Math.random()}`, folderId }]);
      }),
  );
  return () => release();
}

afterEach(() => {
  for (const id of ["f1", "f2"]) photoAdd.dismiss(id);
});

describe("add batch toast", () => {
  test("a clean batch says what happened and is dismissed; one with failures stays up", async () => {
    hoisted.gateway.list.mockResolvedValue([null, { photos: [] }]);
    gallery.load();
    await vi.waitFor(() => expect(galleryActor.snapshot().path[0]).toBe("showingPhotos"));
    hoisted.gateway.add.mockResolvedValueOnce([null, photo]);
    photoAdd.addMany([{ kind: "path", path: "/a.jpg", name: "a.jpg" }], "f1", "library");
    await vi.waitFor(() => expect(hoisted.gateway.add).toHaveBeenCalled());
    await photoAddActor.settled();
    await vi.waitFor(() => expect(batchOf()).toBeUndefined());
    expect(hoisted.toast).toHaveBeenCalledTimes(1);
    expect(hoisted.toast.mock.calls[0][0]).toBe("Added to the album");
    expect(hoisted.toast.mock.calls[0][1].action.label).toBe("Open the album");

    open("/albums/f1");
    hoisted.toast.mockClear();
    hoisted.gateway.add.mockResolvedValueOnce([null, { ...photo, id: "p9", name: "p9.jpg" }]);
    photoAdd.addMany([{ kind: "path", path: "/q.jpg", name: "q.jpg" }], "f1", "library");
    await vi.waitFor(() => expect(batchOf()).toBeUndefined());
    expect(hoisted.toast).not.toHaveBeenCalled();

    hoisted.gateway.add.mockImplementation(async () => [
      null,
      { ...photo, id: `m${Math.random()}` },
    ]);
    photoAdd.addMany(paths(5, "m"), "f1", "library");
    await vi.waitFor(() => expect(hoisted.toast).toHaveBeenCalledTimes(1));
    expect(hoisted.toast.mock.calls[0][0]).toBe("Added 5 to the album");
    expect(hoisted.toast.mock.calls[0][1].action.label).toBe("Dismiss");
    hoisted.gateway.add.mockReset();
    await vi.waitFor(() => expect(batchOf()).toBeUndefined());

    hoisted.toast.mockClear();
    hoisted.gateway.add.mockResolvedValueOnce([{ message: "boom" }, null]);
    photoAdd.addMany([{ kind: "path", path: "/b.jpg", name: "b.jpg" }], "f1", "library");
    await vi.waitFor(() => expect(batchOf()?.running).toBe(false));
    await photoAddActor.settled();
    expect(hoisted.toast).not.toHaveBeenCalled();
    expect(batchOf()?.failed).toHaveLength(1);
  });

  test("a batch with duplicates stays 10 s with Dismiss", async () => {
    hoisted.toast.mockClear();
    hoisted.gateway.list.mockResolvedValue([null, { photos: [photo] }]);
    gallery.load();
    await vi.waitFor(() => expect(galleryActor.snapshot().path[0]).toBe("showingPhotos"));
    hoisted.gateway.add.mockResolvedValueOnce([null, photo]);
    hoisted.gateway.add.mockResolvedValueOnce([null, { ...photo, id: "p2", name: "p2.jpg" }]);
    photoAdd.addMany(
      [
        { kind: "path", path: "/d.jpg", name: "d.jpg" },
        { kind: "path", path: "/e.jpg", name: "e.jpg" },
      ],
      "f1",
      "library",
    );
    await vi.waitFor(() => expect(hoisted.toast).toHaveBeenCalledTimes(1));
    expect(hoisted.toast.mock.calls[0][0]).toContain("· 1 already there");
    expect(hoisted.toast.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        duration: 10_000,
        action: expect.objectContaining({ label: "Dismiss" }),
      }),
    );
  });

  test("a stopped batch that added one toasts what went in", async () => {
    hoisted.toast.mockClear();
    hoisted.gateway.add.mockReset();
    open("/albums/f1");
    const release = holdNextAdd("f1");
    photoAdd.addMany(paths(3, "t"), "f1", "library");
    await vi.waitFor(() => expect(hoisted.gateway.add).toHaveBeenCalledTimes(1));
    photoAdd.stop("f1");
    release();
    await vi.waitFor(() => expect(hoisted.toast).toHaveBeenCalledTimes(1));
    expect(hoisted.toast.mock.calls[0][0]).toBe("Stopped. Added to the album");
    await vi.waitFor(() => expect(batchOf()).toBeUndefined());
  });

  test("the next batch of an album closes the line its last one left", async () => {
    hoisted.gateway.add.mockReset();
    open("/albums/f1");
    hoisted.gateway.add.mockImplementation(async () => [
      null,
      { ...photo, id: `n${Math.random()}` },
    ]);
    const closed: string[] = [];
    hoisted.toast.mockImplementation((message: string) => () => void closed.push(message));
    photoAdd.addMany(paths(5, "x"), "f1", "library");
    await vi.waitFor(() => expect(batchOf()).toBeUndefined());
    photoAdd.addMany(paths(6, "y"), "f1", "library");
    await vi.waitFor(() => expect(batchOf()).toBeUndefined());
    hoisted.toast.mockReset();
    expect(closed).toEqual(["Added 5 to the album"]);
  });

  test("a stopped batch that got nothing in is silent, and its card goes", async () => {
    hoisted.toast.mockClear();
    hoisted.gateway.add.mockReset();
    open("/albums/f2");
    const release = holdNextAdd("f2");
    photoAdd.addMany(paths(1, "u"), "f2", "library");
    await vi.waitFor(() => expect(hoisted.gateway.add).toHaveBeenCalledTimes(1));
    // f1 waits behind f2's add in flight, so stopping it leaves nothing in.
    photoAdd.addMany(paths(2, "w"), "f1", "library");
    photoAdd.stop("f1");
    await vi.waitFor(() => expect(batchOf("f1")).toBeUndefined());
    release();
    await photoAddActor.settled();
    await vi.waitFor(() => expect(batchOf("f2")).toBeUndefined());
    expect(hoisted.toast).not.toHaveBeenCalled();
  });
});
