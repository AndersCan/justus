import { describe, expect, test, vi } from "vite-plus/test";
import { galleryMachine, galleryViewModel, gallery, galleryActor } from "./gallery-machine";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), remove: vi.fn() },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

interface PhotoOptions {
  name?: string;
  folderId?: string;
}

function photo(id: string, options: PhotoOptions = {}) {
  return {
    id,
    url: `blob:${id}`,
    name: options.name ?? "beach.jpg",
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "m", name: "M" },
    folderId: options.folderId ?? "f1",
  };
}

type Ok = Promise<[unknown, unknown]>;
type Fakes = Partial<{
  list: () => Ok;
  remove: (...args: any[]) => Ok;
}>;

function build(fakes: Fakes = {}) {
  const port = {
    list: vi.fn(fakes.list ?? (async () => [null, { photos: [] }])),
    remove: vi.fn(fakes.remove ?? (async () => [null, undefined])),
  };
  const actor = galleryMachine.create({ gateway: port as any });
  const send = (type: string, payload?: unknown) => (actor as any).send({ type, payload });
  const stateOf = () => actor.snapshot().path[0];
  const ctx = () => actor.snapshot().context;
  return { actor, port, send, stateOf, ctx };
}

async function ready(h: ReturnType<typeof build>) {
  h.send("LOAD");
  await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
}

const idsOf = (h: ReturnType<typeof build>) => h.ctx().photos.map((p: { id: string }) => p.id);

/** A photo this phone added, as PHOTO_ADDED carries it. */
const added = (id: string) => ({ item: { id, folderId: "f1" }, photo: photo(id) });

/** An answer the test gives when it wants to. */
function later() {
  let land: (answer: [unknown, unknown]) => void = () => {};
  const answer: Ok = new Promise((resolve) => (land = resolve));
  return { answer, land: (value: unknown) => land([null, value]) };
}

describe("gallery factory", () => {
  test("load puts the listed photos in context", async () => {
    const h = build({ list: async () => [null, { photos: [photo("p1")] }] });
    await ready(h);
    expect(h.ctx().photos).toEqual([photo("p1")]);
  });

  test("a push during a reload loads the list once more", async () => {
    let land!: () => void;
    const h = build();
    await ready(h);
    h.port.list
      .mockImplementationOnce(
        () =>
          new Promise<[unknown, unknown]>(
            (resolve) => (land = () => resolve([null, { photos: [] }])),
          ),
      )
      .mockResolvedValueOnce([null, { photos: [photo("p9")] }]);
    h.send("LOAD");
    await vi.waitFor(() => expect(h.stateOf()).toBe("loadingPhotos"));
    h.send("LOAD");
    land();
    await vi.waitFor(() => expect(h.ctx().photos.map((p: { id: string }) => p.id)).toEqual(["p9"]));
    expect(h.stateOf()).toBe("showingPhotos");
  });

  test("remove drops the photo from its own album only", async () => {
    const h = build({
      list: async () => [
        null,
        { photos: [photo("p1"), photo("p1", { name: "x.jpg", folderId: "f2" })] },
      ],
    });
    await ready(h);
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.ctx().photos).toHaveLength(1));
    expect(h.port.remove).toHaveBeenCalledWith("p1", "f1");
    expect(h.ctx().photos[0]).toMatchObject({ id: "p1", folderId: "f2" });
    expect(h.stateOf()).toBe("showingPhotos");
  });

  test("a failed removal keeps the photo and shows the error", async () => {
    const h = build({
      list: async () => [null, { photos: [photo("p1")] }],
      remove: async () => [new Error("not allowed"), null],
    });
    await ready(h);
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.ctx().error).toBe("not allowed"));
    expect(h.stateOf()).toBe("couldNotRemovePhoto");
    expect(h.ctx().photos).toHaveLength(1);
  });

  test("a deleted photo says so once", async () => {
    const h = build({ list: async () => [null, { photos: [photo("p1")] }] });
    const outputs: unknown[] = [];
    h.actor.on("output", { fn: (e) => void outputs.push(e) });
    await ready(h);
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.ctx().photos).toHaveLength(0));
    expect(outputs).toEqual([
      expect.objectContaining({ type: "PHOTO_DELETED", payload: { id: "p1", folderId: "f1" } }),
    ]);
  });

  test("a photo already deleted drops from the list and says nothing", async () => {
    const outputs: unknown[] = [];
    const h = build({
      list: async () => [null, { photos: [photo("p1")] }],
      remove: async () => [{ code: "justus.photos/not-found", message: "No photo p1" }, null],
    });
    h.actor.on("output", { fn: (e) => void outputs.push(e) });
    await ready(h);
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.ctx().photos).toHaveLength(0));
    expect(h.stateOf()).toBe("showingPhotos");
    expect(h.ctx().error).toBeNull();
    expect(outputs).toEqual([]);
  });

  test("a failed delete keeps its reason in context but not in the banner", async () => {
    const h = build({
      list: async () => [null, { photos: [photo("p1")] }],
      remove: async () => [new Error("not allowed"), null],
    });
    const outputs: unknown[] = [];
    h.actor.on("output", { fn: (e) => void outputs.push(e) });
    await ready(h);
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.stateOf()).toBe("couldNotRemovePhoto"));
    expect(galleryViewModel(h.actor.snapshot(), null).error).toBeNull();
    expect(h.ctx().error).toBe("not allowed");
    expect(outputs).toEqual([{ type: "PHOTO_NOT_DELETED", payload: { id: "p1", folderId: "f1" } }]);
  });

  describe("from couldNotRemovePhoto", () => {
    const failed = async () => {
      const h = build({
        list: async () => [null, { photos: [photo("p1")] }],
        remove: async () => [new Error("not allowed"), null],
      });
      await ready(h);
      h.send("REMOVE", { id: "p1", folderId: "f1" });
      await vi.waitFor(() => expect(h.stateOf()).toBe("couldNotRemovePhoto"));
      return h;
    };

    test("the view model is settled and not busy", async () => {
      const h = await failed();
      expect(galleryViewModel(h.actor.snapshot(), null)).toMatchObject({
        settled: true,
        busy: false,
        error: null,
      });
    });

    test.each([
      ["LOAD", undefined, "loadingPhotos"],
      ["REMOVE", { id: "p1", folderId: "f1" }, "removingPhoto"],
    ] as const)("%s enters the same state as from ready", async (type, payload, next) => {
      const h = await failed();
      h.send(type, payload);
      expect(h.stateOf()).toBe(next);
    });
  });

  test("settled is true only in ready and couldNotRemovePhoto", async () => {
    const h = build();
    expect(galleryViewModel(h.actor.snapshot(), null).settled).toBe(false);
    await ready(h);
    expect(galleryViewModel(h.actor.snapshot(), null).settled).toBe(true);
  });

  test("a load failure shows the error, and Try again recovers", async () => {
    const h = build();
    h.port.list.mockResolvedValueOnce([new Error("no data"), null]);
    h.send("LOAD");
    await vi.waitFor(() => expect(h.stateOf()).toBe("couldNotLoadPhotos"));
    expect(h.ctx().error).toBe("no data");
    h.send("RETRY");
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(h.ctx().error).toBeNull();
  });

  test("a list with no photos is a load failure", async () => {
    const h = build({ list: async () => [null, {}] });
    h.send("LOAD");
    await vi.waitFor(() => expect(h.stateOf()).toBe("couldNotLoadPhotos"));
    expect(h.ctx().error).toMatch(/no photos/);
  });
});

describe("a photo added (PHOTO_ADDED)", () => {
  const listed = async () => [null, { photos: [photo("p1"), photo("p2")] }] as [unknown, unknown];

  test("while photos show, it is on top once", async () => {
    const h = build({ list: listed });
    await ready(h);
    h.send("PHOTO_ADDED", added("p9"));
    h.send("PHOTO_ADDED", added("p9"));
    expect(h.stateOf()).toBe("showingPhotos");
    expect(idsOf(h)).toEqual(["p9", "p1", "p2"]);
  });

  test("during a list read, it is on top once", async () => {
    const list = later();
    const h = build({ list: listed });
    await ready(h);
    h.port.list.mockReturnValueOnce(list.answer);
    h.send("LOAD");
    await vi.waitFor(() => expect(h.stateOf()).toBe("loadingPhotos"));
    h.send("PHOTO_ADDED", added("p9"));
    h.send("PHOTO_ADDED", added("p9"));
    expect(idsOf(h)).toEqual(["p9", "p1", "p2"]);
    list.land({ photos: [photo("p9"), photo("p1"), photo("p2")] });
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(idsOf(h)).toEqual(["p9", "p1", "p2"]);
  });

  test("during a delete, it is on top once", async () => {
    let finish: (value: [unknown, unknown]) => void = () => {};
    const h = build({
      list: listed,
      remove: () => new Promise((resolve) => (finish = resolve)),
    });
    await ready(h);
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.stateOf()).toBe("removingPhoto"));
    h.send("PHOTO_ADDED", added("p9"));
    h.send("PHOTO_ADDED", added("p9"));
    expect(idsOf(h)).toEqual(["p9", "p1", "p2"]);
    finish([null, undefined]);
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(idsOf(h)).toEqual(["p9", "p2"]);
  });

  test("after a failed load, it is on top once", async () => {
    const h = build({ list: async () => [new Error("no data"), null] });
    h.send("LOAD");
    await vi.waitFor(() => expect(h.stateOf()).toBe("couldNotLoadPhotos"));
    h.send("PHOTO_ADDED", added("p9"));
    h.send("PHOTO_ADDED", added("p9"));
    expect(h.stateOf()).toBe("couldNotLoadPhotos");
    expect(idsOf(h)).toEqual(["p9"]);
  });

  test("during a list read the list lacks, it stays on screen at every snapshot", async () => {
    const list = later();
    const h = build({ list: listed });
    await ready(h);
    h.port.list
      .mockReturnValueOnce(list.answer)
      .mockResolvedValue([null, { photos: [photo("p9"), photo("p1"), photo("p2")] }]);
    h.send("LOAD");
    await vi.waitFor(() => expect(h.stateOf()).toBe("loadingPhotos"));
    const before = h.port.list.mock.calls.length;
    const seen: string[][] = [];
    h.actor.on("change", { fn: () => void seen.push(idsOf(h)) });
    h.send("PHOTO_ADDED", added("p9"));
    list.land({ photos: [photo("p1"), photo("p2")] });
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(seen.length).toBeGreaterThan(0);
    // From the moment it shows it is never gone again.
    const sinceShown = seen.slice(seen.findIndex((ids) => ids.includes("p9")));
    for (const ids of sinceShown) expect(ids).toContain("p9");
    expect(h.port.list).toHaveBeenCalledTimes(before + 1);
    expect(idsOf(h)).toEqual(["p9", "p1", "p2"]);
  });

  test("during a list read that already holds it, it is shown once and the list is not read again", async () => {
    const list = later();
    const h = build({ list: listed });
    await ready(h);
    h.port.list.mockReturnValueOnce(list.answer);
    h.send("LOAD");
    await vi.waitFor(() => expect(h.stateOf()).toBe("loadingPhotos"));
    const before = h.port.list.mock.calls.length;
    h.send("PHOTO_ADDED", added("p9"));
    list.land({ photos: [photo("p9"), photo("p1"), photo("p2")] });
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(idsOf(h)).toEqual(["p9", "p1", "p2"]);
    expect(h.port.list).toHaveBeenCalledTimes(before);
  });

  test("two photos added during a list read keep newest first", async () => {
    const list = later();
    const h = build({ list: listed });
    await ready(h);
    h.port.list
      .mockReturnValueOnce(list.answer)
      .mockResolvedValue([null, { photos: [photo("p9"), photo("p8"), photo("p1"), photo("p2")] }]);
    h.send("LOAD");
    await vi.waitFor(() => expect(h.stateOf()).toBe("loadingPhotos"));
    h.send("PHOTO_ADDED", added("p8"));
    h.send("PHOTO_ADDED", added("p9"));
    list.land({ photos: [photo("p1"), photo("p2")] });
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(idsOf(h)).toEqual(["p9", "p8", "p1", "p2"]);
  });

  test("for the photo whose delete is being sent, it does not cancel that delete", async () => {
    let finish: (value: [unknown, unknown]) => void = () => {};
    const h = build({
      list: listed,
      remove: () => new Promise((resolve) => (finish = resolve)),
    });
    await ready(h);
    h.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.stateOf()).toBe("removingPhoto"));
    h.send("PHOTO_ADDED", added("p1"));
    expect(h.ctx().pendingRemove).toEqual({ id: "p1", folderId: "f1" });
    expect(h.ctx().heldRemoves).toEqual([{ id: "p1", folderId: "f1" }]);
    finish([null, undefined]);
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(h.port.remove).toHaveBeenCalledTimes(1);
    expect(h.port.remove).toHaveBeenCalledWith("p1", "f1");
    expect(idsOf(h)).toEqual(["p2"]);
  });
});

describe("a delete confirmed while the list is loading", () => {
  test("runs once the list lands and drops the photo", async () => {
    let land!: () => void;
    let calls = 0;
    const h = build({
      list: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve([null, { photos: [photo("p1"), photo("p2")] }]);
        return new Promise((r) => (land = () => r([null, { photos: [photo("p1"), photo("p2")] }])));
      },
    });
    await ready(h);
    h.send("LOAD");
    expect(h.stateOf()).toBe("loadingPhotos");
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    expect(h.port.remove).not.toHaveBeenCalled();
    land();
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(h.port.remove).toHaveBeenCalledWith("p1", "f1");
    expect(idsOf(h)).toEqual(["p2"]);
  });

  test("a list that fails says the delete did not happen", async () => {
    let calls = 0;
    const h = build({
      list: () => {
        calls += 1;
        return Promise.resolve(
          calls === 1 ? [null, { photos: [photo("p1")] }] : [new Error("down"), null],
        );
      },
    });
    await ready(h);
    h.send("LOAD");
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.stateOf()).toBe("couldNotRemovePhoto"));
    expect(h.port.remove).not.toHaveBeenCalled();
    expect(idsOf(h)).toEqual(["p1"]);
  });
});

describe("a delete waiting on a load, with other work", () => {
  const gated = (lists: () => unknown[][]) => {
    let calls = 0;
    const lands: Array<() => void> = [];
    const list = (): Promise<any> => {
      calls += 1;
      const photos = lists()[Math.min(calls - 1, lists().length - 1)];
      if (calls === 1) return Promise.resolve([null, { photos }]);
      return new Promise((r) => lands.push(() => r([null, { photos }])));
    };
    return { list, lands };
  };

  test("runs on the list that landed, not the one before", async () => {
    const g = gated(() => [[photo("p1")], [photo("p1"), photo("p2")]]);
    const h = build({ list: g.list });
    await ready(h);
    h.send("LOAD");
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    g.lands.shift()!();
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(idsOf(h)).toEqual(["p2"]);
  });

  test("a sync during the load still reloads after the delete", async () => {
    const g = gated(() => [[photo("p1"), photo("p2")]]);
    const h = build({ list: g.list });
    await ready(h);
    h.send("LOAD");
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    h.send("LOAD");
    g.lands.shift()!();
    await vi.waitFor(() => expect(h.port.remove).toHaveBeenCalled());
    await vi.waitFor(() => expect(h.stateOf()).toBe("loadingPhotos"));
  });

  test("many LOADs during one read lead to one more read", async () => {
    const g = gated(() => [[photo("p1"), photo("p2")]]);
    const h = build({ list: g.list });
    await ready(h);
    h.send("LOAD");
    const before = h.port.list.mock.calls.length;
    h.send("LOAD");
    h.send("LOAD");
    h.send("LOAD");
    g.lands.shift()!();
    await vi.waitFor(() => expect(h.stateOf()).toBe("loadingPhotos"));
    g.lands.shift()?.();
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(h.port.list).toHaveBeenCalledTimes(before + 1);
  });

  test("a second delete during the load does not replace the first", async () => {
    const g = gated(() => [[photo("p1"), photo("p2")]]);
    const h = build({ list: g.list });
    await ready(h);
    h.send("LOAD");
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    h.send("REMOVE", { id: "p2", folderId: "f1" });
    g.lands.shift()!();
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(h.port.remove.mock.calls).toEqual([["p1", "f1"]]);
  });
});

const single = () => galleryActor.snapshot().context;

describe("gallery singleton", () => {
  test("holds photos and error in its context", async () => {
    expect(gallery.state()).toBe("photosNotLoaded");
    expect(single().photos).toEqual([]);
    expect(single().error).toBeNull();

    hoisted.gateway.list.mockResolvedValueOnce([null, { photos: [photo("p0")] }]);
    gallery.load();
    await vi.waitFor(() => expect(gallery.state()).toBe("showingPhotos"));
    expect(single().photos).toEqual([photo("p0")]);

    gallery.photoAdded({ id: "p1", folderId: "f1" }, photo("p1"));
    expect(single().photos.map((p) => p.id)).toEqual(["p1", "p0"]);

    hoisted.gateway.list.mockResolvedValueOnce([new Error("no data"), null]);
    gallery.load();
    await vi.waitFor(() => expect(gallery.state()).toBe("couldNotLoadPhotos"));
    expect(single().error).toMatch(/no data/);
  });
});

describe("gallery last synced and view model", () => {
  test("synced stores the time in context and survives a reload", async () => {
    const h = build();
    expect(h.ctx().lastSyncAt).toBeUndefined();
    h.send("SYNCED", { at: 5 });
    expect(h.ctx().lastSyncAt).toBe(5);
    await ready(h);
    expect(h.ctx().lastSyncAt).toBe(5);
  });

  test("the singleton stores lastSyncAt", () => {
    gallery.synced(7);
    expect(single().lastSyncAt).toBe(7);
  });

  test("galleryViewModel: initial snapshot, role from the passed status", () => {
    const h = build();
    expect(galleryViewModel(h.actor.snapshot(), null)).toEqual({
      state: "photosNotLoaded",
      hasList: false,
      busy: false,
      canAdd: false,
      settled: false,
      error: null,
      fatal: false,
      photos: [],
      role: null,
    });
    const status = { folder: { role: "reader" } } as any;
    expect(galleryViewModel(h.actor.snapshot(), status).role).toBe("reader");
  });

  test("galleryViewModel: busy while removing", async () => {
    const h = build({
      list: async () => [null, { photos: [photo("p1")] }],
      remove: () => new Promise(() => {}),
    });
    await ready(h);
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    const vm = galleryViewModel(h.actor.snapshot(), null);
    expect(vm.state).toBe("removingPhoto");
    expect(vm.busy).toBe(true);
  });
});

describe("gallery canAdd", () => {
  function canAddOf(harness: ReturnType<typeof build>) {
    return galleryViewModel(harness.actor.snapshot(), null).canAdd;
  }

  test("canAdd is true while photos show", async () => {
    const harness = build();
    await ready(harness);
    expect(canAddOf(harness)).toBe(true);
  });

  test("canAdd is true while a reload is in flight", async () => {
    let listCalls = 0;
    const harness = build({
      list: () => {
        listCalls += 1;
        return listCalls === 1 ? Promise.resolve([null, { photos: [] }]) : new Promise(() => {});
      },
    });
    await ready(harness);
    harness.send("LOAD");
    await vi.waitFor(() => expect(harness.stateOf()).toBe("loadingPhotos"));
    expect(canAddOf(harness)).toBe(true);
  });

  test("canAdd is true while a delete runs", async () => {
    const harness = build({
      list: async () => [null, { photos: [photo("p1")] }],
      remove: () => new Promise(() => {}),
    });
    await ready(harness);
    harness.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(harness.stateOf()).toBe("removingPhoto"));
    expect(canAddOf(harness)).toBe(true);
  });

  test("canAdd is false after a failed load", async () => {
    const harness = build({ list: async () => [new Error("no data"), null] });
    harness.send("LOAD");
    await vi.waitFor(() => expect(harness.stateOf()).toBe("couldNotLoadPhotos"));
    expect(canAddOf(harness)).toBe(false);
  });
});
