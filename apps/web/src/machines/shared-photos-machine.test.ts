import { describe, expect, test, vi } from "vite-plus/test";
import type { SharedBatch } from "@justus/core";
import {
  sharedPhotosMachine,
  sharedPhotosViewOf,
  type SharedPhotosPort,
} from "./shared-photos-machine";

vi.mock("../gateway", () => ({ gateway: { sharedIn: { remove: vi.fn() } } }));

const batch = (id: string, n: number): SharedBatch => ({
  id,
  receivedAt: "2026-11-18T00:00:00Z",
  photos: Array.from({ length: n }, (_, i) => ({
    name: `${id}-${i}.jpg`,
    size: 1,
    mime: "image/jpeg",
  })) as never,
});

function setup(
  remove: SharedPhotosPort["remove"] = vi.fn(async () => [null, { removed: 1 }]) as never,
) {
  const actor = sharedPhotosMachine.create({ port: { remove } });
  return { actor, remove: remove as ReturnType<typeof vi.fn> };
}
const listed = (batches: SharedBatch[]) =>
  ({ type: "SHARED_PHOTOS_LISTED", payload: { batches } }) as never;
const shown = (welcome: boolean) => ({ type: "PAGE_SHOWN", payload: { welcome } }) as never;
const started = { type: "ADD_STARTED", payload: { folderId: "f" } } as never;
const ended = (failed: number) => ({ type: "ADD_ENDED", payload: { failed } }) as never;
const notNow = { type: "NOT_NOW" } as never;

describe("sharedPhotos", () => {
  test("an empty list never asks", async () => {
    const { actor } = setup();
    actor.send(listed([]));
    await actor.settled();
    expect(actor.state.name).toBe("noSharedPhotos");
  });

  test("a list while choosing does not change the count", async () => {
    const { actor } = setup();
    actor.send(listed([batch("a", 3)]));
    actor.send(listed([batch("a", 3), batch("b", 2)]));
    await actor.settled();
    expect(sharedPhotosViewOf(actor.snapshot()).count).toBe(3);
  });

  test("Not now removes exactly the shown batches", async () => {
    const { actor, remove } = setup();
    actor.send(listed([batch("a", 3)]));
    actor.send(listed([batch("a", 3), batch("b", 2)]));
    actor.send(notNow);
    await actor.settled();
    expect(remove).toHaveBeenCalledWith(["a"]);
    expect(actor.state.name).toBe("choosingAlbumForSharedPhotos");
    expect(sharedPhotosViewOf(actor.snapshot()).batches.map((b) => b.id)).toEqual(["b"]);
  });

  test("a share during the add is asked about after the inbox is cleared", async () => {
    const { actor, remove } = setup();
    actor.send(listed([batch("a", 3)]));
    actor.send(started);
    actor.send(listed([batch("a", 3), batch("b", 2)]));
    actor.send(ended(0));
    await actor.settled();
    expect(remove).toHaveBeenCalledWith(["a"]);
    expect(actor.state.name).toBe("choosingAlbumForSharedPhotos");
    expect(sharedPhotosViewOf(actor.snapshot()).batches.map((b) => b.id)).toEqual(["b"]);
  });

  test("a share during the add waits for the welcome to end", async () => {
    const { actor } = setup();
    actor.send(listed([batch("a", 3)]));
    actor.send(started);
    actor.send(shown(true));
    actor.send(listed([batch("a", 3), batch("b", 2)]));
    actor.send(ended(0));
    await actor.settled();
    expect(actor.state.name).toBe("noSharedPhotos");
    actor.send(shown(false));
    await actor.settled();
    expect(actor.state.name).toBe("choosingAlbumForSharedPhotos");
  });

  test("a failed add removes nothing and does not ask again until the next list", async () => {
    const { actor, remove } = setup();
    actor.send(listed([batch("a", 3)]));
    actor.send(started);
    actor.send(ended(1));
    actor.send(shown(false));
    await actor.settled();
    expect(remove).not.toHaveBeenCalled();
    expect(actor.state.name).toBe("noSharedPhotos");
  });

  test("a second page of the welcome does not open the sheet over it", async () => {
    const { actor } = setup();
    actor.send(shown(true));
    actor.send(listed([batch("a", 3)]));
    actor.send(shown(true));
    await actor.settled();
    expect(actor.state.name).toBe("noSharedPhotos");
  });

  test("a failed add or a cleared inbox leaves nothing on the sheet", async () => {
    const { actor } = setup();
    actor.send(listed([batch("a", 3)]));
    actor.send(started);
    actor.send(ended(1));
    await actor.settled();
    expect(sharedPhotosViewOf(actor.snapshot())).toEqual({
      asking: false,
      batches: [],
      count: 0,
      videos: 0,
      isCut: false,
    });
    actor.send(listed([batch("a", 3)]));
    actor.send(notNow);
    await actor.settled();
    expect(sharedPhotosViewOf(actor.snapshot())).toEqual({
      asking: false,
      batches: [],
      count: 0,
      videos: 0,
      isCut: false,
    });
  });

  test("a page shown while no welcome is up opens nothing when nothing waits", async () => {
    const { actor } = setup();
    actor.send(shown(false));
    await actor.settled();
    expect(actor.state.name).toBe("noSharedPhotos");
  });

  test("events outside their state are ignored", async () => {
    const { actor, remove } = setup();
    actor.send(ended(0));
    actor.send(notNow);
    await actor.settled();
    expect(actor.state.name).toBe("noSharedPhotos");
    expect(remove).not.toHaveBeenCalled();
  });
});

describe("sharedPhotos errors", () => {
  test.each([
    ["an error", async () => [new Error("boom"), null]],
    ["a throw", async () => Promise.reject(new Error("boom"))],
  ])("a remove that fails with %s warns and ends without asking again", async (_n, remove) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { actor } = setup(remove as never);
    actor.send(listed([batch("a", 3)]));
    actor.send(notNow);
    await actor.settled();
    actor.send(shown(false));
    await actor.settled();
    expect(warn).toHaveBeenCalledWith("justus:share-in.remove-failed", "boom");
    expect(actor.state.name).toBe("noSharedPhotos");
    expect(sharedPhotosViewOf(actor.snapshot())).toEqual({
      asking: false,
      batches: [],
      count: 0,
      videos: 0,
      isCut: false,
    });
    warn.mockRestore();
  });

  test("a share that came during a failed add is asked about", async () => {
    const { actor, remove } = setup();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    actor.send(listed([batch("a", 3)]));
    actor.send(started);
    actor.send(listed([batch("a", 3), batch("b", 2)]));
    actor.send(ended(1));
    await actor.settled();
    expect(remove).not.toHaveBeenCalled();
    expect(sharedPhotosViewOf(actor.snapshot())).toMatchObject({ asking: true, count: 2 });
  });

  test("a failed add warns with the count", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { actor } = setup();
    actor.send(listed([batch("a", 3)]));
    actor.send(started);
    actor.send(ended(2));
    await actor.settled();
    expect(warn).toHaveBeenCalledWith("justus:share-in.add-failed", 2);
    warn.mockRestore();
  });
});

test("the sheet knows when any of its shares had more files than the phone takes", () => {
  const whole = setup().actor;
  whole.send(listed([batch("a", 2)]));
  expect(sharedPhotosViewOf(whole.snapshot()).isCut).toBe(false);
  const cut = setup().actor;
  cut.send(listed([batch("a", 2), { ...batch("b", 50), leftOut: 4 }]));
  expect(sharedPhotosViewOf(cut.snapshot()).isCut).toBe(true);
});

describe("a share with videos", () => {
  const mixed = { ...batch("a", 2), videos: 1 };
  const bothStarted = { type: "ADD_STARTED", payload: { folderId: "f", parts: 2 } } as never;

  test("videos alone ask for an album, and are counted apart", () => {
    const { actor } = setup();
    actor.send(listed([{ ...batch("a", 0), videos: 2 }]));
    expect(sharedPhotosViewOf(actor.snapshot())).toMatchObject({
      asking: true,
      count: 0,
      videos: 2,
    });
  });

  test("the shared copies stay until both the photos and the videos are done", async () => {
    const { actor, remove } = setup();
    actor.send(listed([mixed]));
    actor.send(bothStarted);
    actor.send(ended(0));
    await actor.settled();
    expect(remove).not.toHaveBeenCalled();
    actor.send(ended(0));
    await actor.settled();
    expect(remove).toHaveBeenCalledWith(["a"]);
  });

  test("a failure in the first part keeps the copies", async () => {
    const { actor, remove } = setup();
    actor.send(listed([mixed]));
    actor.send(bothStarted);
    actor.send(ended(1));
    actor.send(ended(0));
    await actor.settled();
    expect(remove).not.toHaveBeenCalled();
    expect(actor.state.name).toBe("noSharedPhotos");
  });
});
