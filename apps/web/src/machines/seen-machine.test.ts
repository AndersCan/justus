import { describe, expect, test, vi } from "vite-plus/test";
import type { SeenRecord } from "@justus/core";
import { seenMachine, isNewPhoto, newCount, seenReady, type SeenPort } from "./seen-machine";

vi.mock("../gateway", () => ({ gateway: { seen: { read: vi.fn(), write: vi.fn() } } }));

const record = (known: Record<string, string[]> = {}, lastAlbum?: string): SeenRecord => ({
  version: 1,
  known,
  ...(lastAlbum === undefined ? {} : { lastAlbum }),
});

async function setup(initial: SeenRecord | Error = record()) {
  const port = {
    read: vi.fn(async () =>
      initial instanceof Error ? [initial, null] : [null, { seen: initial }],
    ),
    write: vi.fn(async (_record: SeenRecord) => [null, {}]),
  };
  const actor = seenMachine.create({ port: port as unknown as SeenPort });
  await actor.settled();
  return { actor, port };
}

const listed = (albums: { albumId: string; photoIds: string[] }[], settled = true) =>
  ({ type: "ALBUMS_LISTED", payload: { albums, settled } }) as never;
const opened = (albumId: string, photoIds: string[] = []) =>
  ({ type: "ALBUM_OPENED", payload: { albumId, photoIds } }) as never;
const ended = (albumId?: string, photoIds: string[] = []) =>
  ({
    type: "VISIT_ENDED",
    payload: { album: albumId === undefined ? undefined : { albumId, photoIds } },
  }) as never;
const ctxOf = (a: Awaited<ReturnType<typeof setup>>["actor"]) => a.snapshot().context;

describe("seen machine", () => {
  test("reads the saved record on start", async () => {
    const { actor } = await setup(record({ f1: ["a"] }, "f1"));
    expect(seenReady(actor.snapshot())).toBe("ready");
    expect(ctxOf(actor).lastAlbum).toBe("f1");
    expect(ctxOf(actor).knownAtVisitStart).toEqual({ f1: ["a"] });
  });

  test("an album listed with no photos makes no record and no write", async () => {
    const { actor, port } = await setup();
    actor.send(listed([{ albumId: "f1", photoIds: [] }]));
    expect(ctxOf(actor).known).toEqual({});
    expect(port.write).not.toHaveBeenCalled();
  });

  test("a listed album's photos are not new, an id added later is", async () => {
    const { actor, port } = await setup();
    actor.send(listed([{ albumId: "f1", photoIds: ["a"] }]));
    expect(port.write).toHaveBeenCalledWith(record({ f1: ["a"] }));
    const ctx = ctxOf(actor);
    expect(isNewPhoto(ctx, { id: "a", folderId: "f1" })).toBe(false);
    expect(isNewPhoto(ctx, { id: "b", folderId: "f1" })).toBe(true);
    actor.send(listed([{ albumId: "f1", photoIds: ["a", "b"] }]));
    expect(port.write).toHaveBeenCalledTimes(1);
    expect(isNewPhoto(ctxOf(actor), { id: "b", folderId: "f1" })).toBe(true);
  });

  test("an unsettled first list is not saved, and the album starts", async () => {
    const { actor, port } = await setup();
    actor.send(listed([{ albumId: "f1", photoIds: ["a"] }], false));
    expect(port.write).not.toHaveBeenCalled();
    expect(ctxOf(actor).starting).toEqual(["f1"]);
  });

  test("an unsettled first list, then a settled one: saved once, with the album", async () => {
    const { actor, port } = await setup();
    actor.send(listed([{ albumId: "f1", photoIds: ["a"] }], false));
    actor.send(listed([{ albumId: "f1", photoIds: ["a"] }], true));
    expect(port.write).toHaveBeenCalledTimes(1);
    expect(port.write).toHaveBeenCalledWith(record({ f1: ["a"] }));
    expect(ctxOf(actor).starting).toEqual([]);
  });

  test("an album half-loaded before a restart: its photos are not saved, so the full list after restart marks nothing new", async () => {
    const first = await setup();
    first.actor.send(listed([{ albumId: "f1", photoIds: ["a"] }], false));
    expect(first.port.write).not.toHaveBeenCalled();
    const second = await setup(record());
    second.actor.send(
      listed(
        [
          { albumId: "f1", photoIds: ["a", "b"] },
          { albumId: "f2", photoIds: ["x"] },
        ],
        true,
      ),
    );
    expect(isNewPhoto(ctxOf(second.actor), { id: "b", folderId: "f1" })).toBe(false);
    expect(isNewPhoto(ctxOf(second.actor), { id: "x", folderId: "f2" })).toBe(false);
  });

  test("a still-starting album is left out of a save made for another album", async () => {
    const { actor, port } = await setup();
    actor.send(listed([{ albumId: "f1", photoIds: ["a"] }], false));
    expect(port.write).not.toHaveBeenCalled();
    actor.send(opened("f2", []));
    expect(port.write).toHaveBeenCalledWith(record({}, "f2"));
    expect(port.write.mock.calls[0][0].known).not.toHaveProperty("f1");
  });

  test("photos listed before settling join the first list and are not new, after settling a further photo is", async () => {
    const { actor, port } = await setup();
    actor.send(listed([{ albumId: "f1", photoIds: ["a"] }], false));
    actor.send(listed([{ albumId: "f1", photoIds: ["a", "b"] }], false));
    expect(ctxOf(actor).known).toEqual({ f1: ["a", "b"] });
    expect(isNewPhoto(ctxOf(actor), { id: "b", folderId: "f1" })).toBe(false);
    actor.send(listed([{ albumId: "f1", photoIds: ["a", "b"] }], true));
    expect(ctxOf(actor).starting).toEqual([]);
    actor.send(listed([{ albumId: "f1", photoIds: ["a", "b", "c"] }], true));
    expect(isNewPhoto(ctxOf(actor), { id: "c", folderId: "f1" })).toBe(true);
    expect(port.write).toHaveBeenLastCalledWith(record({ f1: ["a", "b"] }));
    expect(port.write.mock.calls.every(([r]) => !("starting" in r))).toBe(true);
  });

  test("an app closed before settling: the album is not in the saved record, so it is not new at the next start", async () => {
    const first = await setup();
    first.actor.send(listed([{ albumId: "f1", photoIds: ["a"] }], false));
    expect(first.port.write).not.toHaveBeenCalled();
    const second = await setup(record());
    expect(ctxOf(second.actor).starting).toEqual([]);
    second.actor.send(listed([{ albumId: "f1", photoIds: ["a", "b"] }], true));
    expect(isNewPhoto(ctxOf(second.actor), { id: "a", folderId: "f1" })).toBe(false);
    expect(isNewPhoto(ctxOf(second.actor), { id: "b", folderId: "f1" })).toBe(false);
  });

  test("the same unsettled list sent twice emits no second change and writes nothing", async () => {
    const { actor, port } = await setup();
    const changed = vi.fn();
    actor.on("change", { fn: changed });
    const albums = [{ albumId: "f1", photoIds: ["a"] }];
    actor.send(listed(albums, false));
    const afterFirst = changed.mock.calls.length;
    expect(afterFirst).toBeGreaterThan(0);
    actor.send(listed(albums, false));
    expect(changed).toHaveBeenCalledTimes(afterFirst);
    expect(port.write).not.toHaveBeenCalled();
  });

  test("the person's own photos and photos of unlisted albums are never new", async () => {
    const { actor } = await setup(record({ f1: ["a"] }));
    const ctx = ctxOf(actor);
    expect(isNewPhoto(ctx, { id: "b", folderId: "f1", mine: true })).toBe(false);
    expect(isNewPhoto(ctx, { id: "b", folderId: "f2" })).toBe(false);
    expect(isNewPhoto(ctx, { id: "b" })).toBe(false);
  });

  test("what arrived while the album was open is new until the person leaves, and not after", async () => {
    const { actor, port } = await setup(record({ f1: ["a"] }));
    actor.send(opened("f1", ["a"]));
    expect(isNewPhoto(ctxOf(actor), { id: "b", folderId: "f1" })).toBe(true);
    actor.send(ended("f1", ["a", "b"]));
    expect(port.write).toHaveBeenLastCalledWith(record({ f1: ["a", "b"] }, "f1"));
    expect(isNewPhoto(ctxOf(actor), { id: "b", folderId: "f1" })).toBe(false);
  });

  test("the app closed on the album page: what was there at the open is known, what arrived later is new at the next start", async () => {
    const first = await setup(record({ f1: ["a"] }));
    first.actor.send(opened("f1", ["a", "b"]));
    const saved = first.port.write.mock.calls[0][0];
    const second = await setup(saved);
    expect(isNewPhoto(ctxOf(second.actor), { id: "b", folderId: "f1" })).toBe(false);
    second.actor.send(opened("f1", ["a", "b", "c"]));
    expect(isNewPhoto(ctxOf(second.actor), { id: "c", folderId: "f1" })).toBe(true);
    second.actor.send(ended("f1", ["a", "b", "c"]));
    expect(isNewPhoto(ctxOf(second.actor), { id: "c", folderId: "f1" })).toBe(false);
  });

  test("leaving one album for another keeps the other's marks", async () => {
    const { actor } = await setup(record({ f1: ["a"], f2: ["x"] }));
    actor.send(opened("f1", ["a", "b"]));
    actor.send(ended("f1", ["a", "b"]));
    actor.send(opened("f2", ["x", "y"]));
    expect(isNewPhoto(ctxOf(actor), { id: "b", folderId: "f1" })).toBe(false);
    expect(isNewPhoto(ctxOf(actor), { id: "y", folderId: "f2" })).toBe(true);
  });

  test("leaving an album with no record, or with nothing arrived, writes nothing", async () => {
    const { actor, port } = await setup(record({ f1: ["a"] }));
    actor.send(ended("f9", ["x"]));
    actor.send(ended("f1", ["a"]));
    actor.send(ended());
    expect(ctxOf(actor).known).toEqual({ f1: ["a"] });
    expect(port.write).not.toHaveBeenCalled();
  });

  test("opening an album remembers it", async () => {
    const { actor, port } = await setup();
    actor.send(opened("f1"));
    expect(port.write).toHaveBeenCalledTimes(1);
    expect(port.read).toHaveBeenCalledTimes(1);
    expect(port.write).toHaveBeenCalledWith(record({}, "f1"));
    expect(ctxOf(actor).lastAlbum).toBe("f1");
  });

  test("opening an album saves its photos as known and keeps them new until the visit ends", async () => {
    const { actor, port } = await setup(record({ f1: ["a"] }));
    actor.send(opened("f1", ["a", "b"]));
    expect(port.write).toHaveBeenCalledWith(record({ f1: ["a", "b"] }, "f1"));
    expect(isNewPhoto(ctxOf(actor), { id: "b", folderId: "f1" })).toBe(true);
    actor.send(ended());
    expect(isNewPhoto(ctxOf(actor), { id: "b", folderId: "f1" })).toBe(false);
  });

  test("opening an album with no record saves only the last album", async () => {
    const { actor, port } = await setup();
    actor.send(opened("f1", ["a"]));
    expect(port.write).toHaveBeenCalledWith(record({}, "f1"));
  });

  test("a photo that arrives after the open is still new after the visit", async () => {
    const { actor } = await setup(record({ f1: ["a"] }));
    actor.send(opened("f1", ["a", "b"]));
    actor.send(ended());
    expect(isNewPhoto(ctxOf(actor), { id: "c", folderId: "f1" })).toBe(true);
  });

  test("a failed save is logged and the next change writes the full record", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { actor, port } = await setup(record({ f1: ["a"] }));
    port.write.mockResolvedValueOnce([new Error("disk"), null] as never);
    actor.send(ended("f1", ["b"]));
    await actor.settled();
    await Promise.resolve();
    actor.send(ended("f1", ["c"]));
    expect(port.write).toHaveBeenLastCalledWith(record({ f1: ["a", "b", "c"] }));
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  test("a rejected save is logged and the next change still writes", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { actor, port } = await setup(record({ f1: ["a"] }));
    port.write.mockRejectedValueOnce(new Error("gone"));
    actor.send(ended("f1", ["b"]));
    await actor.settled();
    await Promise.resolve();
    await Promise.resolve();
    expect(spy).toHaveBeenCalledWith("seen: could not save", expect.any(Error));
    actor.send(ended("f1", ["c"]));
    expect(port.write).toHaveBeenLastCalledWith(record({ f1: ["a", "b", "c"] }));
    spy.mockRestore();
  });

  test("inputs wait while the record is being read", () => {
    const port = { read: vi.fn(() => new Promise(() => {})), write: vi.fn() };
    const actor = seenMachine.create({ port: port as unknown as SeenPort });
    actor.send(opened("f1"));
    expect(seenReady(actor.snapshot())).toBe("reading");
    expect(port.write).not.toHaveBeenCalled();
  });

  test("a record that cannot be read marks nothing and is never written", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { actor, port } = await setup(new Error("disk"));
    expect(seenReady(actor.snapshot())).toBe("unreadable");
    actor.send(listed([{ albumId: "f1", photoIds: ["a"] }]));
    actor.send(opened("f1"));
    actor.send(ended("f1", ["a"]));
    expect(port.write).not.toHaveBeenCalled();
    expect(isNewPhoto(ctxOf(actor), { id: "b", folderId: "f1" })).toBe(false);
    spy.mockRestore();
  });

  test("newCount counts everywhere, or only in the given albums", async () => {
    const { actor } = await setup(record({ f1: ["a"], f2: [] }));
    const ctx = ctxOf(actor);
    const photos = [
      { id: "b", folderId: "f1" },
      { id: "c", folderId: "f2" },
      { id: "d", folderId: "f2", mine: true },
      { id: "e", folderId: "f3" },
    ];
    expect(newCount(ctx, photos)).toBe(2);
    expect(newCount(ctx, photos, ["f1"])).toBe(1);
    expect(newCount(ctx, photos, [])).toBe(0);
  });
});
