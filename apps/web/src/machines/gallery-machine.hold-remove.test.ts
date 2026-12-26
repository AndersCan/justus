import { describe, expect, test, vi } from "vite-plus/test";
import { galleryMachine, galleryViewModel } from "./gallery-machine";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

const photo = (id: string, name = "beach.jpg", folderId = "f1") => ({ id, name, folderId });

type Ok = Promise<[unknown, unknown]>;
type Fakes = Partial<{
  list: () => Ok;
  add: (...args: any[]) => Ok;
  upload: (...args: any[]) => Ok;
  remove: (...args: any[]) => Ok;
}>;

/** A gallery actor on a fake port; the same setup as gallery-machine.test.ts. */
function build(fakes: Fakes = {}) {
  const port = {
    list: vi.fn(fakes.list ?? (async () => [null, { photos: [photo("p1"), photo("p2")] }])),
    add: vi.fn(fakes.add ?? (async () => [null, photo("p9")])),
    upload: vi.fn(fakes.upload ?? (async () => [null, { id: "u1" }])),
    remove: vi.fn(fakes.remove ?? (async () => [null, undefined])),
  };
  const actor = galleryMachine.create({ gateway: port as any });
  const send = (type: string, payload?: unknown) => (actor as any).send({ type, payload });
  const stateOf = () => actor.snapshot().path[0];
  const shown = () => galleryViewModel(actor.snapshot(), null).photos.map((p) => p.id);
  return { actor, port, send, stateOf, shown };
}

async function ready(h: ReturnType<typeof build>) {
  h.send("LOAD");
  await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
}

describe("a held delete (Undo window)", () => {
  test("the held photo leaves the view list and is not sent to the album", async () => {
    const h = build();
    await ready(h);
    h.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    expect(h.shown()).toEqual(["p2"]);
    expect(h.actor.snapshot().context.heldRemoves).toEqual([{ id: "p1", folderId: "f1" }]);
    await new Promise((r) => setTimeout(r, 10));
    expect(h.port.remove).not.toHaveBeenCalled();
    expect(h.stateOf()).toBe("showingPhotos");
  });

  test("undo brings the photo back and nothing is sent", async () => {
    const h = build();
    await ready(h);
    h.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    h.send("UNDO_REMOVE", { id: "p1", folderId: "f1" });
    expect(h.shown()).toEqual(["p1", "p2"]);
    expect(h.actor.snapshot().context.heldRemoves).toEqual([]);
    await new Promise((r) => setTimeout(r, 10));
    expect(h.port.remove).not.toHaveBeenCalled();
  });

  test("a photos reload while held still leaves the photo out of the view", async () => {
    const h = build();
    await ready(h);
    h.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    h.send("LOAD");
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(h.actor.snapshot().context.photos.map((p: { id: string }) => p.id)).toContain("p1");
    expect(h.shown()).toEqual(["p2"]);
  });

  test("holding the same photo twice holds it once", async () => {
    const h = build();
    await ready(h);
    h.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    h.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    expect(h.actor.snapshot().context.heldRemoves).toHaveLength(1);
  });

  test("the remove sent after the window ends drops the photo and the hold", async () => {
    const h = build();
    await ready(h);
    h.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(h.port.remove).toHaveBeenCalledWith("p1", "f1");
    expect(h.actor.snapshot().context.heldRemoves).toEqual([]);
    expect(h.actor.snapshot().context.photos.map((p: { id: string }) => p.id)).toEqual(["p2"]);
  });

  test("a failed remove shows the photo again", async () => {
    const h = build({ remove: async () => [new Error("not allowed"), null] });
    await ready(h);
    h.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    h.send("REMOVE", { id: "p1", folderId: "f1" });
    await vi.waitFor(() => expect(h.stateOf()).toBe("couldNotRemovePhoto"));
    expect(h.actor.snapshot().context.heldRemoves).toEqual([]);
    expect(h.shown()).toEqual(["p1", "p2"]);
  });
});

/** An answer the test gives when it wants to. */
function later() {
  let land: (answer: [unknown, unknown]) => void = () => {};
  const answer: Ok = new Promise((resolve) => (land = resolve));
  return { answer, land: (value: unknown) => land([null, value]) };
}

describe("a photo picked again while its delete is held", () => {
  const held = (id: string) => ({ id, folderId: "f1" });
  // A phone's pick carries the photo; a browser upload answers with an id only.
  const picks = [
    ["from a phone's picker or a share", { photo: photo("p1") }],
    ["in a browser", {}],
  ] as const;
  const pickedAs = (id: string) => ({ item: held(id), photo: photo(id) });

  test.each(picks)("%s, it shows again and its delete is taken back", async (_name, pick) => {
    const h = build();
    await ready(h);
    h.send("HOLD_REMOVE", held("p1"));
    h.send("HOLD_REMOVE", held("p2"));
    h.send("PHOTO_ADDED", { item: held("p1"), ...pick });
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(h.shown()).toEqual(["p1"]);
    expect(h.actor.snapshot().context.heldRemoves).toEqual([held("p2")]);
    expect(h.port.remove).not.toHaveBeenCalled();
  });

  test("a delete that waits for the album's list is not sent", async () => {
    const list = later();
    const h = build();
    await ready(h);
    h.port.list.mockReturnValueOnce(list.answer);
    h.send("LOAD");
    h.send("HOLD_REMOVE", held("p1"));
    h.send("REMOVE", held("p1"));
    h.send("PHOTO_ADDED", pickedAs("p1"));
    list.land({ photos: [photo("p1"), photo("p2")] });
    await vi.waitFor(() => expect(h.stateOf()).toBe("showingPhotos"));
    expect(h.shown()).toEqual(["p1", "p2"]);
    expect(h.port.remove).not.toHaveBeenCalled();
  });

  test("a pick of another photo leaves a waiting delete in place", async () => {
    const list = later();
    const h = build();
    await ready(h);
    h.port.list.mockReturnValueOnce(list.answer);
    h.send("LOAD");
    h.send("HOLD_REMOVE", held("p1"));
    h.send("REMOVE", held("p1"));
    h.send("PHOTO_ADDED", pickedAs("p9"));
    // The list is read again after the delete, for the photo this one lacks.
    h.port.list.mockResolvedValue([null, { photos: [photo("p9"), photo("p2")] }]);
    list.land({ photos: [photo("p1"), photo("p2")] });
    await vi.waitFor(() => expect(h.port.remove).toHaveBeenCalledWith("p1", "f1"));
    await vi.waitFor(() => expect(h.shown()).toEqual(["p9", "p2"]));
  });

  const answers = [
    ["is done", [null, undefined], ["p9", "p2"], "showingPhotos"],
    ["fails", [new Error("not allowed"), null], ["p9", "p1", "p2"], "couldNotRemovePhoto"],
  ] as const;
  test.each(answers)(
    "a pick while the delete runs is shown once that %s",
    async (_name, answer, shown, end) => {
      let finish: (value: [unknown, unknown]) => void = () => {};
      const h = build({ remove: () => new Promise((resolve) => (finish = resolve)) });
      await ready(h);
      h.send("HOLD_REMOVE", held("p1"));
      h.send("REMOVE", held("p1"));
      h.send("PHOTO_ADDED", pickedAs("p9"));
      expect(h.port.remove).toHaveBeenCalledTimes(1);
      finish([...answer]);
      await vi.waitFor(() => expect(h.shown()).toEqual(shown));
      expect(h.port.remove).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(h.stateOf()).toBe(end));
    },
  );
});
