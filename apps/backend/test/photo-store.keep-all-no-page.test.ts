/**
 * A computer without mobile data keeps an album in full with no page open. No test here lists the
 * album before the photos came: the listing is what starts a fetch, so a list would hide a missing one.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { LIST_AGAIN_MS } from "../src/keep-all/list-again.ts";
import { createPhotoStore, type PhotoStoreDeps } from "../src/photo-store.ts";
import { short, type P2pEvent } from "../src/p2p-log.ts";
import type { PeerEvent, PeerNetwork } from "../src/ports/peer-network.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import {
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
  type FakeStoreDeps,
} from "./fakes/fake-store-deps.ts";

type Store = ReturnType<typeof createPhotoStore>;

interface Computer {
  store: Store;
  deps: FakeStoreDeps;
  /** How often this event was logged since the start, for the drive `ofDrive` alone when given. */
  count: (event: string, ofDrive?: string) => number;
}

const open: Store[] = [];
afterEach(async () => {
  for (const store of open.splice(0)) await store.close();
});

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** Time for a listing to start and end, twice. */
const TWO_LISTINGS_MS = 2 * LIST_AGAIN_MS + 1_000;

async function start(from: FakeStoreDeps, options: Partial<PhotoStoreDeps> = {}) {
  const events: P2pEvent[] = [];
  const deps = { ...restarted(from), log: (event: P2pEvent) => events.push(event), ...options };
  const store = createPhotoStore(deps);
  open.push(store);
  await store.ready();
  const count = (name: string, ofDrive?: string) =>
    events.filter(({ event, fields }) => {
      return event === name && (ofDrive === undefined || fields.drive === short(ofDrive));
    }).length;
  return { store, deps, count } satisfies Computer;
}

async function stop(store: Store) {
  open.splice(open.indexOf(store), 1);
  await store.close();
}

async function addPhoto(store: Store, name: string) {
  const bytes = new Uint8Array(Buffer.from(name));
  expect((await store.addBytes(name, bytes))[0]).toBeNull();
}

/** Ada's album with one photo, on a computer of Ben's that joined it and says whether to keep it all. */
async function joinedAlbum({ isKept = true } = {}) {
  const hub = createFakeHub();
  const ada = fakeStoreDeps({ hub, deviceName: "Ada" });
  const ben = fakeStoreDeps({ hub, deviceName: "Ben" });
  const adaStore = createPhotoStore(ada);
  open.push(adaStore);
  await adaStore.ready();
  const joined = await start(ben, { isUnmetered: true });
  const benStore = joined.store;
  const [failed, created] = await adaStore.createFolder("Trip");
  if (failed) throw failed;
  const { id, shareKey } = created.folder;
  expect((await adaStore.setActive(id))[0]).toBeNull();
  await addPhoto(adaStore, "first.jpg");
  // The album Ben has open is another one: only the open album is listed at a start.
  const [ownFailed, own] = await benStore.createFolder("Ben's own");
  if (ownFailed) throw ownFailed;
  const ownKey = await joinThroughAsk(adaStore, id, benStore, shareKey);
  const { folders } = await benStore.folders();
  const folderId = folders.find((folder) => folder.shareKey === shareKey)!.id;
  if (isKept) await benStore.setKeepAll({ folderId, isOn: true, mobileData: false });
  expect((await benStore.setActive(own.folder.id))[0]).toBeNull();
  return { ada, adaStore, ben, joined, folderId: id, ownKey };
}

/** Cy joins Ada's album as a Viewer. */
async function letInViewer(ada: FakeStoreDeps, options: { adaStore: Store; folderId: string }) {
  const { adaStore, folderId } = options;
  const viewer = createPhotoStore(fakeStoreDeps({ hub: ada.hub, deviceName: "Cy" }));
  open.push(viewer);
  await viewer.ready();
  const { folders } = await adaStore.folders();
  const code = folders.find((folder) => folder.id === folderId)?.invite?.code ?? "";
  const { identityDrive: owner } = adaStore.debugState() as { identityDrive: string };
  expect((await viewer.ask({ code, owner }))[0]).toBeNull();
  await expect.poll(async () => (await adaStore.requests()).requests.length).toBe(1);
  const [request] = (await adaStore.requests()).requests;
  const key = request?.requesterKey ?? "";
  expect((await adaStore.respond(folderId, key, true, "reader"))[0]).toBeNull();
}

/** The same with Ben's app closed before it fetched anything. */
async function albumOfAda(options: { isKept?: boolean } = {}) {
  const album = await joinedAlbum(options);
  await stop(album.joined.store);
  expect(album.joined.count("holding.marked")).toBe(0);
  return album;
}

/** Ends every connection of `deps`' phone and makes new ones, with no change to any drive. */
function reconnecting(deps: FakeStoreDeps) {
  const conns = new Set<number>();
  const { network } = deps;
  const { start: startNetwork } = network;
  network.start = (...[identity, onEvent, ...rest]: Parameters<PeerNetwork["start"]>) => {
    function hear(event: PeerEvent): void {
      if (event.type === "connected") conns.add(event.conn);
      onEvent(event);
    }
    startNetwork(identity, hear, ...rest);
  };
  return () => {
    for (const conn of conns) network.drop(conn);
    network.join("ab".repeat(32), { server: false });
  };
}

async function namesHere(store: Store) {
  const photos = await store.list({ all: true });
  return photos
    .filter((photo) => photo.holders?.here)
    .map((photo) => photo.name)
    .sort();
}

async function kept(computer: Computer, photos: number) {
  await expect.poll(() => computer.count("holding.marked"), { timeout: 10_000 }).toBe(photos);
}

describe("a computer without mobile data and no page open", () => {
  it("fetches what the album lacks at a start, and a photo added later", async () => {
    const { adaStore, ben } = await albumOfAda();
    const computer = await start(ben, { isUnmetered: true });
    await kept(computer, 1);
    await addPhoto(adaStore, "second.jpg");
    await kept(computer, 2);
    expect(await namesHere(computer.store)).toEqual(["first.jpg", "second.jpg"]);
  }, 30_000);

  it("does not list again for the held marks it wrote itself", async () => {
    const album = await joinedAlbum();
    const { ada, adaStore, joined, ownKey } = album;
    await kept(joined, 1);
    // A new person on the album's lists: from then on the app hears each change of its own drive too.
    await letInViewer(ada, album);
    await sleep(TWO_LISTINGS_MS);
    const lists = joined.count("keepAll.list");
    const ownChanges = joined.count("drive.change", ownKey);
    await addPhoto(adaStore, "second.jpg");
    await kept(joined, 2);
    await sleep(TWO_LISTINGS_MS);
    expect(joined.count("drive.change", ownKey)).toBeGreaterThan(ownChanges);
    expect(joined.count("keepAll.list")).toBe(lists + 1);
  }, 30_000);

  it("lists again when a friend's phone connects again, though no album changed", async () => {
    const { ben } = await albumOfAda();
    const deps = restarted(ben);
    const reconnect = reconnecting(deps);
    const computer = await start(ben, { isUnmetered: true, network: deps.network });
    await kept(computer, 1);
    await sleep(TWO_LISTINGS_MS);
    const before = computer.count("keepAll.list");
    reconnect();
    await expect.poll(() => computer.count("keepAll.list"), { timeout: 5_000 }).toBe(before + 1);
  }, 30_000);

  it("fetches when the friend who has the photo connects", async () => {
    const { ada, adaStore, ben } = await albumOfAda();
    await stop(adaStore);
    const computer = await start(ben, { isUnmetered: true });
    await sleep(TWO_LISTINGS_MS);
    expect(computer.count("holding.marked")).toBe(0);
    await start(ada);
    await kept(computer, 1);
  }, 30_000);

  it("fetches when a page takes back that it is on mobile data", async () => {
    const { adaStore, ben } = await albumOfAda();
    const computer = await start(ben, { isUnmetered: true });
    await computer.store.setNetwork({ mobileData: true });
    await addPhoto(adaStore, "second.jpg");
    await sleep(TWO_LISTINGS_MS);
    expect(computer.count("keepAll.list")).toBe(0);
    await computer.store.setNetwork({ mobileData: false });
    await kept(computer, 2);
  }, 30_000);

  it("leaves an album that is not kept in full alone", async () => {
    const { adaStore, ben } = await albumOfAda({ isKept: false });
    const computer = await start(ben, { isUnmetered: true });
    await addPhoto(adaStore, "second.jpg");
    await sleep(TWO_LISTINGS_MS);
    expect(computer.count("keepAll.list")).toBe(0);
    expect(computer.count("holding.marked")).toBe(0);
  }, 30_000);

  it("fetches nothing without the start argument, also when told it is not on mobile data", async () => {
    const { adaStore, ben } = await albumOfAda();
    const phone = await start(ben);
    await phone.store.setNetwork({ mobileData: false });
    await addPhoto(adaStore, "second.jpg");
    await sleep(TWO_LISTINGS_MS);
    expect(phone.count("keepAll.list")).toBe(0);
    expect(phone.count("holding.marked")).toBe(0);
  }, 30_000);
});
