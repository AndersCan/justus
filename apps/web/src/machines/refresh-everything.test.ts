import { VirtualClock } from "@mantaq/core";
import { onOutput } from "@mantaq/sugar";
import { describe, expect, test } from "vite-plus/test";
import { foldersMachine } from "./folders-machine";
import { galleryMachine } from "./gallery-machine";
import { refreshEverything, type RefreshedActors } from "./refresh-everything";
import { refreshAsked, refreshMachine, SHORTEST_REFRESH_MS } from "./refresh-machine";
import { requestsMachine } from "./requests-machine";
import { syncMachine } from "./sync-machine";

/** A hand-written stand-in for one list's actor: asking it sets `loading`; `settle` moves it on. */
function listActor(loading: string, start = "idle") {
  let name = start;
  const listeners = new Set<() => void>();
  const notify = () => [...listeners].forEach((fn) => fn());
  const part = {
    asks: 0,
    snapshot: () => ({ path: [name] }),
    on: (_event: "change", options: { fn: () => void }) => {
      listeners.add(options.fn);
      return () => listeners.delete(options.fn);
    },
    /** How many listeners are still attached to this list. */
    listeners: () => listeners.size,
    send: () => {
      part.asks += 1;
      name = loading;
      notify();
    },
    settle(next: string) {
      name = next;
      notify();
    },
  };
  return part;
}

function allLists() {
  return {
    gallery: listActor("loadingPhotos"),
    sync: listActor("checkingAlbum"),
    folders: listActor("loadingAlbums"),
    requests: listActor("loadingRequests"),
  };
}

const asActors = (lists: ReturnType<typeof allLists>) => lists as unknown as RefreshedActors;

describe("refresh everything", () => {
  test("all four lists are asked to read again", async () => {
    const lists = allLists();
    const done = refreshEverything(asActors(lists), new AbortController().signal);
    expect(lists.gallery.asks).toBe(1);
    expect(lists.sync.asks).toBe(1);
    expect(lists.folders.asks).toBe(1);
    expect(lists.requests.asks).toBe(1);
    lists.gallery.settle("showingPhotos");
    lists.sync.settle("up");
    lists.folders.settle("showingAlbums");
    lists.requests.settle("showingRequests");
    await expect(done).resolves.toEqual([null, true]);
  });

  test("resolves only after the last list stops loading", async () => {
    const lists = allLists();
    let resolved = false;
    const done = refreshEverything(asActors(lists), new AbortController().signal).then(
      (outcome) => {
        resolved = true;
        return outcome;
      },
    );
    lists.gallery.settle("showingPhotos");
    lists.sync.settle("up");
    lists.folders.settle("showingAlbums");
    await Promise.resolve();
    expect(resolved).toBe(false);
    lists.requests.settle("showingRequests");
    await expect(done).resolves.toEqual([null, true]);
  });

  test("a list in its could-not state gives an Error", async () => {
    const lists = allLists();
    const done = refreshEverything(asActors(lists), new AbortController().signal);
    lists.gallery.settle("showingPhotos");
    lists.sync.settle("couldNotCheckAlbum");
    lists.folders.settle("showingAlbums");
    lists.requests.settle("showingRequests");
    const [error, value] = await done;
    expect(error).toBeInstanceOf(Error);
    expect(value).toBeNull();
  });

  test("a list in __error gives an Error", async () => {
    const lists = allLists();
    const done = refreshEverything(asActors(lists), new AbortController().signal);
    lists.gallery.settle("showingPhotos");
    lists.sync.settle("up");
    lists.folders.settle("__error");
    lists.requests.settle("showingRequests");
    const [error, value] = await done;
    expect(error).toBeInstanceOf(Error);
    expect(value).toBeNull();
  });

  test("a gallery busy adding photos is not waited for", async () => {
    const lists = allLists();
    lists.gallery.send = () => {
      lists.gallery.asks += 1;
    };
    lists.gallery.settle("addingPhotos");
    const done = refreshEverything(asActors(lists), new AbortController().signal);
    expect(lists.gallery.asks).toBe(1);
    lists.sync.settle("up");
    lists.folders.settle("showingAlbums");
    lists.requests.settle("showingRequests");
    await expect(done).resolves.toEqual([null, true]);
  });

  test("aborting while one list still loads gives an Error and leaves no listener", async () => {
    const lists = allLists();
    const controller = new AbortController();
    const done = refreshEverything(asActors(lists), controller.signal);
    lists.gallery.settle("showingPhotos");
    controller.abort();
    const [error, value] = await done;
    expect(error).toBeInstanceOf(Error);
    expect(value).toBeNull();
    expect(lists.gallery.listeners()).toBe(0);
    expect(lists.sync.listeners()).toBe(0);
    expect(lists.folders.listeners()).toBe(0);
    expect(lists.requests.listeners()).toBe(0);
  });

  test("a list that has finished leaves no listener behind", async () => {
    const lists = allLists();
    const done = refreshEverything(asActors(lists), new AbortController().signal);
    lists.gallery.settle("showingPhotos");
    expect(lists.gallery.listeners()).toBe(0);
    expect(lists.sync.listeners()).toBe(1);
    lists.sync.settle("up");
    lists.folders.settle("showingAlbums");
    lists.requests.settle("showingRequests");
    await expect(done).resolves.toEqual([null, true]);
    expect(lists.sync.listeners()).toBe(0);
  });

  test("an already aborted signal asks for nothing and gives an Error", async () => {
    const lists = allLists();
    const controller = new AbortController();
    controller.abort();
    const [error, value] = await refreshEverything(asActors(lists), controller.signal);
    expect(error).toBeInstanceOf(Error);
    expect(value).not.toBe(true);
    expect(lists.gallery.asks).toBe(0);
    expect(lists.sync.listeners()).toBe(0);
  });
});

/** Every request waits until `answerAll`, then fails. */
function heldGateway() {
  const waiting: Array<() => void> = [];
  const asked = () =>
    new Promise((resolve) => waiting.push(() => resolve([new Error("offline"), null])));
  const gateway = new Proxy({}, { get: () => asked });
  return { gateway, answerAll: () => waiting.splice(0).forEach((answer) => answer()) };
}

test("the app's own lists are loading as soon as they are asked, so none counts as there too early", async () => {
  const { gateway, answerAll } = heldGateway();
  const options = { gateway: gateway as never };
  const lists = {
    gallery: galleryMachine.create(options),
    sync: syncMachine.create(options),
    folders: foldersMachine.create(options),
    requests: requestsMachine.create(options),
  };
  const clock = VirtualClock();
  const actor = refreshMachine.create({
    clock,
    refreshAll: (signal) => refreshEverything(lists, signal),
  });
  const ended: unknown[] = [];
  onOutput(actor, (output) => ended.push(output.payload));

  actor.send(refreshAsked.create());
  expect(Object.values(lists).map((list) => list.snapshot().path[0])).toEqual([
    "loadingPhotos",
    "checkingAlbum",
    "loadingAlbums",
    "loadingRequests",
  ]);
  clock.advance(SHORTEST_REFRESH_MS);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(ended).toEqual([]);

  answerAll();
  await actor.settled();
  expect(ended).toEqual([{ failed: true }]);
});
