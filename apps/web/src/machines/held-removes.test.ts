import { describe, expect, test, vi } from "vite-plus/test";
import { galleryMachine, galleryViewModel } from "./gallery-machine";
import { keepHeldRemoves } from "./held-removes";

const hoisted = vi.hoisted(() => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

const photo = (id: string) => ({ id, name: `${id}.jpg`, folderId: "f1" });

type Ok = Promise<[unknown, unknown]>;

/** A tab's sessionStorage, kept across the "reload" of a test. */
function memoryStore() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
}

/** One page load: a fresh gallery actor on a fake album, its held deletes kept in `store`. */
function pageLoad(
  store: ReturnType<typeof memoryStore>,
  remove: () => Ok = async () => [null, undefined],
) {
  const port = {
    list: vi.fn(async () => [null, { photos: [photo("p1"), photo("p2")] }]),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(remove),
  };
  const actor = galleryMachine.create({ gateway: port as never });
  const notDeleted: string[] = [];
  keepHeldRemoves(actor, { store, onNotDeleted: (held) => notDeleted.push(held.id) });
  const send = (type: string, payload?: unknown) => (actor as any).send({ type, payload });
  const shown = () => galleryViewModel(actor.snapshot(), null).photos.map((p) => p.id);
  const stateOf = () => actor.snapshot().path[0];
  return { actor, port, send, shown, stateOf, notDeleted };
}

async function loaded(page: ReturnType<typeof pageLoad>) {
  page.send("LOAD");
  await vi.waitFor(() => expect(page.stateOf()).toBe("showingPhotos"));
}

describe("a delete held when the page reloads (#1224)", () => {
  test("the next load sends it once and the photo stays gone", async () => {
    const store = memoryStore();
    const before = pageLoad(store);
    await loaded(before);
    before.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });

    const after = pageLoad(store);
    expect(after.shown()).toEqual([]);
    await loaded(after);
    await vi.waitFor(() => expect(after.port.remove).toHaveBeenCalledTimes(1));
    expect(after.port.remove).toHaveBeenCalledWith("p1", "f1");
    await vi.waitFor(() => expect(after.stateOf()).toBe("showingPhotos"));
    expect(after.shown()).toEqual(["p2"]);
    expect(store.items.size).toBe(0);
    await new Promise((r) => setTimeout(r, 10));
    expect(after.port.remove).toHaveBeenCalledTimes(1);
  });

  test("two held deletes both go out, one after the other", async () => {
    const store = memoryStore();
    const before = pageLoad(store);
    await loaded(before);
    before.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    before.send("HOLD_REMOVE", { id: "p2", folderId: "f1" });

    const after = pageLoad(store);
    await loaded(after);
    await vi.waitFor(() => expect(after.port.remove).toHaveBeenCalledTimes(2));
    expect(after.port.remove.mock.calls).toEqual([
      ["p1", "f1"],
      ["p2", "f1"],
    ]);
  });

  test("a delete taken back with Undo is not sent after the reload", async () => {
    const store = memoryStore();
    const before = pageLoad(store);
    await loaded(before);
    before.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    before.send("UNDO_REMOVE", { id: "p1", folderId: "f1" });

    const after = pageLoad(store);
    await loaded(after);
    await new Promise((r) => setTimeout(r, 10));
    expect(after.port.remove).not.toHaveBeenCalled();
    expect(after.shown()).toEqual(["p1", "p2"]);
  });

  test("a resent delete that fails shows the photo again and is reported", async () => {
    const store = memoryStore();
    const before = pageLoad(store);
    await loaded(before);
    before.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });

    const after = pageLoad(store, async () => [{ message: "offline" }, null]);
    after.send("LOAD");
    await vi.waitFor(() => expect(after.notDeleted).toEqual(["p1"]));
    expect(after.shown()).toEqual(["p1", "p2"]);
    expect(store.items.size).toBe(0);
  });

  test("only well-formed stored entries are sent", async () => {
    const store = memoryStore();
    const entries = [null, 7, { id: 5 }, { id: "p1", folderId: 3 }, { id: "p2", folderId: "f1" }];
    store.setItem("justus:held-removes", JSON.stringify(entries));
    const page = pageLoad(store);
    await loaded(page);
    await vi.waitFor(() => expect(page.port.remove).toHaveBeenCalledTimes(1));
    expect(page.port.remove).toHaveBeenCalledWith("p2", "f1");
  });

  test("a delete taken back after the reload, before the album shows, is not sent", async () => {
    const store = memoryStore();
    const before = pageLoad(store);
    await loaded(before);
    before.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });

    const after = pageLoad(store);
    after.send("UNDO_REMOVE", { id: "p1", folderId: "f1" });
    await loaded(after);
    await new Promise((r) => setTimeout(r, 10));
    expect(after.port.remove).not.toHaveBeenCalled();
  });

  test("a photo kept after the reload and deleted later gets its Undo window again", async () => {
    const store = memoryStore();
    const before = pageLoad(store);
    await loaded(before);
    before.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });

    const after = pageLoad(store);
    after.port.add.mockResolvedValue([null, photo("p1")]);
    after.send("LOAD");
    after.send("ADD_MANY", { sources: [{ kind: "path", path: "/p1.jpg" }], folderId: "f1" });
    await vi.waitFor(() => expect(after.stateOf()).toBe("showingPhotos"));
    expect(after.shown()).toEqual(["p1", "p2"]);
    after.send("HOLD_REMOVE", { id: "p1", folderId: "f1" });
    await new Promise((r) => setTimeout(r, 10));
    expect(after.port.remove).not.toHaveBeenCalled();
    expect(after.shown()).toEqual(["p2"]);
  });

  test("a stored list that does not parse is ignored", async () => {
    const store = memoryStore();
    store.setItem("justus:held-removes", "{not json");
    const page = pageLoad(store);
    await loaded(page);
    await new Promise((r) => setTimeout(r, 10));
    expect(page.port.remove).not.toHaveBeenCalled();
    expect(page.shown()).toEqual(["p1", "p2"]);
  });
});
