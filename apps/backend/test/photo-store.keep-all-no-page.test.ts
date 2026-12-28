/**
 * A computer without mobile data keeps an album in full with no page open. No test here lists the
 * album before the photos came: the listing is what starts a fetch, so a list would hide a missing one.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { LIST_AGAIN_MS } from "../src/keep-all/list-again.ts";
import { createPhotoStore, type PhotoStoreDeps } from "../src/photo-store.ts";
import { short, type P2pEvent } from "../src/p2p-log.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import type { PeerEvent, PeerNetwork } from "../src/ports/peer-network.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinThroughAsk,
  peerPhone,
  restarted,
  type FakeStoreDeps,
} from "./fakes/fake-store-deps.ts";
import { smallPhoto } from "./small-photo.ts";

type Store = ReturnType<typeof createPhotoStore>;

interface Computer {
  store: Store;
  deps: FakeStoreDeps;
  /** How often this event was logged since the start, for the drive `ofDrive` alone when given. */
  count: (event: string, ofDrive?: string) => number;
  /** Names of the deleted photos a page was told about. */
  toldDeleted: () => string[];
}

const open: Store[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const store of open.splice(0)) await store.close();
});

/** For "nothing happens": a listing reads drives, which fake timers do not wait for. */
function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** From here on a long wait passes at once with `vi.advanceTimersByTimeAsync`; short ones still pass by themselves. */
function fakeWaits(): void {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date"],
    shouldAdvanceTime: true,
  });
}

/** Time for a listing to start and end, twice. */
const TWO_LISTINGS_MS = 2 * LIST_AGAIN_MS + 1_000;

async function start(from: FakeStoreDeps, options: Partial<PhotoStoreDeps> = {}) {
  const events: P2pEvent[] = [];
  const deleted: string[] = [];
  const deps: FakeStoreDeps = {
    ...restarted(from),
    log: (event: P2pEvent) => events.push(event),
    ...options,
    onChanged(change) {
      for (const { name } of change.deleted?.photos ?? []) deleted.push(name);
      options.onChanged?.(change);
    },
  };
  const store = createPhotoStore(deps);
  open.push(store);
  await store.ready();
  const count = (name: string, ofDrive?: string) =>
    events.filter(({ event, fields }) => {
      return event === name && (ofDrive === undefined || fields.drive === short(ofDrive));
    }).length;
  return { store, deps, count, toldDeleted: () => deleted } satisfies Computer;
}

async function stop(store: Store) {
  open.splice(open.indexOf(store), 1);
  await store.close();
}

async function addPhoto(store: Store, name: string) {
  const [failed, photo] = await store.addBytes(name, smallPhoto(...Buffer.from(name)));
  if (failed) throw failed;
  return photo;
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
  const first = await addPhoto(adaStore, "first.jpg");
  // The album Ben has open is another one: only the open album is listed at a start.
  const [ownFailed, own] = await benStore.createFolder("Ben's own");
  if (ownFailed) throw ownFailed;
  const ownKey = await joinThroughAsk(adaStore, id, benStore, shareKey);
  const { folders } = await benStore.folders();
  const folderId = folders.find((folder) => folder.shareKey === shareKey)!.id;
  if (isKept) await benStore.setKeepAll({ folderId, isOn: true, mobileData: false });
  expect((await benStore.setActive(own.folder.id))[0]).toBeNull();
  return { ada, adaStore, ben, joined, folderId: id, shareKey, ownKey, first };
}

interface LetInViewerOptions {
  adaStore: Store;
  folderId: string;
  server?: PhotoStoreDeps["server"];
}

/** Cy joins Ada's album as a Viewer. */
async function letInViewer(ada: FakeStoreDeps, options: LetInViewerOptions) {
  const { adaStore, folderId } = options;
  const viewer = createPhotoStore(
    fakeStoreDeps({ hub: ada.hub, deviceName: "Cy", server: options.server }),
  );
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
  return viewer;
}

/** The same with Ben's app closed before it fetched anything. */
async function albumOfAda(options: { isKept?: boolean } = {}) {
  const album = await joinedAlbum(options);
  await stop(album.joined.store);
  expect(album.joined.count("holding.marked")).toBe(0);
  return album;
}

interface ChangedDriveOptions {
  key: string;
  change: (drive: Drive) => void;
}

/** The drives of `deps`' phone after a restart, its copy of the drive `key` changed when it is opened. */
function withChangedDrive(deps: FakeStoreDeps, options: ChangedDriveOptions) {
  const { drives } = restarted(deps);
  const openDrive = drives.open.bind(drives);
  let isChanged = false;
  drives.open = async (...args: Parameters<typeof openDrive>) => {
    const opened = await openDrive(...args);
    const [, drive] = opened;
    if (drive?.key === options.key && !isChanged) {
      isChanged = true;
      options.change(drive);
    }
    return opened;
  };
  return drives;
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

  it("does not list again when somebody who is not in the album connects", async () => {
    const { ben } = await albumOfAda();
    const computer = await start(ben, { isUnmetered: true });
    await kept(computer, 1);
    await sleep(TWO_LISTINGS_MS);
    const lists = computer.count("keepAll.list");
    const connected = computer.count("presence.change");
    const topic = "cd".repeat(32);
    peerPhone(ben.hub, { identityKey: "ef".repeat(32) }).network.join(topic, { server: true });
    computer.deps.network.join(topic, { server: false });
    await expect.poll(() => computer.count("presence.change")).toBe(connected + 1);
    await sleep(TWO_LISTINGS_MS);
    expect(computer.count("keepAll.list")).toBe(lists);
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

  it("fetches once it learns whose drive the album is on, though the album did not change", async () => {
    const { ben, shareKey } = await albumOfAda();
    let isUnreadable = true;
    const drives = withChangedDrive(ben, {
      key: shareKey,
      change(drive) {
        const readSmall = drive.readSmall.bind(drive);
        drive.readSmall = async (...args: Parameters<typeof readSmall>) => {
          if (isUnreadable && args[0] === "/device.json") throw new Error("not here yet");
          return readSmall(...args);
        };
      },
    });
    const computer = await start(ben, { isUnmetered: true, drives });
    await sleep(TWO_LISTINGS_MS);
    expect(computer.count("holding.marked")).toBe(0);
    isUnreadable = false;
    // A change of another album: the app reads again whose drive is whose.
    await addPhoto(computer.store, "own.jpg");
    await kept(computer, 1);
  }, 30_000);

  it("fetches once the file index a listing lacked has arrived", async () => {
    const { ben, shareKey } = await albumOfAda();
    let isCut = true;
    const drives = withChangedDrive(ben, {
      key: shareKey,
      change(drive) {
        const list = drive.list.bind(drive);
        drive.list = (...args: Parameters<typeof list>) => {
          if (isCut && args[0].startsWith("/photos")) throw new Error("BLOCK_NOT_AVAILABLE");
          return list(...args);
        };
        drive.fetchIndex = async () => {
          isCut = false;
          return "fetched";
        };
      },
    });
    const computer = await start(ben, { isUnmetered: true, drives });
    await kept(computer, 1);
  }, 30_000);

  it("tries a file whose bytes stopped coming again after a minute", async () => {
    const { ben, shareKey } = await albumOfAda();
    let tries = 0;
    const drives = withChangedDrive(ben, {
      key: shareKey,
      change(drive) {
        const readRange = drive.readRange.bind(drive);
        drive.readRange = async (...args: Parameters<typeof readRange>) => {
          tries += 1;
          return tries === 1 ? { kind: "timedOut" } : readRange(...args);
        };
      },
    });
    fakeWaits();
    const computer = await start(ben, { isUnmetered: true, drives });
    await expect.poll(() => computer.count("keepAll.gaveUp"), { timeout: 10_000 }).toBe(1);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(tries).toBe(1);
    await vi.advanceTimersByTimeAsync(10_000);
    await kept(computer, 1);
  }, 30_000);

  it("looks again every ten minutes while the disk is full", async () => {
    const { ben, shareKey } = await albumOfAda();
    const roomy = ben.fs.statfsSync("/");
    let free = 0;
    const fs = { ...ben.fs, statfsSync: () => ({ ...roomy, bavail: free }) };
    const drives = withChangedDrive(ben, {
      key: shareKey,
      change(drive) {
        // The fake has every listed file here at once.
        drive.bytesHere = async () => 0;
      },
    });
    fakeWaits();
    const computer = await start(ben, { isUnmetered: true, fs, drives });
    const looks = () => computer.count("video.notFetched");
    await expect.poll(looks, { timeout: 10_000 }).toBe(1);
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(looks()).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000 + LIST_AGAIN_MS);
    await expect.poll(looks).toBe(2);
    free = roomy.bavail;
    await vi.advanceTimersByTimeAsync(10 * 60_000 + LIST_AGAIN_MS);
    await kept(computer, 1);
  }, 30_000);

  it("looks again after a minute, not after the ten minutes a full disk waited", async () => {
    const { adaStore, ben, shareKey } = await albumOfAda();
    const roomy = ben.fs.statfsSync("/");
    let free = 0;
    const fs = { ...ben.fs, statfsSync: () => ({ ...roomy, bavail: free }) };
    let tries = 0;
    const drives = withChangedDrive(ben, {
      key: shareKey,
      change(drive) {
        // The fake has every listed file here at once.
        drive.bytesHere = async () => 0;
        const readRange = drive.readRange.bind(drive);
        drive.readRange = async (...args: Parameters<typeof readRange>) => {
          tries += 1;
          return tries === 1 ? { kind: "timedOut" } : readRange(...args);
        };
      },
    });
    fakeWaits();
    const computer = await start(ben, { isUnmetered: true, fs, drives });
    await expect.poll(() => computer.count("video.notFetched"), { timeout: 10_000 }).toBe(1);
    // The next look is in ten minutes. The disk gets room, and a new photo starts a look now: one file stops coming.
    free = roomy.bavail;
    await addPhoto(adaStore, "second.jpg");
    await expect.poll(() => computer.count("keepAll.gaveUp"), { timeout: 10_000 }).toBe(1);
    await kept(computer, 1);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(tries).toBe(2);
    await vi.advanceTimersByTimeAsync(10_000 + LIST_AGAIN_MS);
    await kept(computer, 2);
  }, 30_000);

  it("fetches when a Viewer gets the photo, though its adder is away", async () => {
    const album = await joinedAlbum({ isKept: true });
    const { ada, adaStore, ben, joined } = album;
    const server = new FakeLoopbackServer();
    const viewer = await letInViewer(ada, {
      ...album,
      server: server as unknown as PhotoStoreDeps["server"],
    });
    await kept(joined, 1);
    await sleep(TWO_LISTINGS_MS);
    await stop(joined.store);
    await addPhoto(adaStore, "second.jpg");
    const seen = async () =>
      (await viewer.list({ all: true })).find((p) => p.name === "second.jpg");
    await expect.poll(async () => (await seen())?.url).toBeDefined();
    await stop(adaStore);
    const computer = await start(ben, { isUnmetered: true });
    await sleep(TWO_LISTINGS_MS);
    expect(computer.count("holding.marked")).toBe(0);
    const { pathname } = new URL((await seen())?.url ?? "");
    expect((await server.getForTest(pathname)).status).toBe(200);
    await kept(computer, 1);
  }, 30_000);
});

describe("a photo deleted while a computer keeps the album by itself", () => {
  /** Ben's computer after a page listed the album; its first look whether `first.jpg` is still here fails. */
  async function computerLookingAgain({ hasPage }: { hasPage: boolean }) {
    const { adaStore, ben, shareKey, first, folderId } = await albumOfAda();
    const check = { fails: false };
    const drives = withChangedDrive(ben, {
      key: shareKey,
      change(drive) {
        const has = drive.has.bind(drive);
        drive.has = async (path) => {
          if (check.fails && path.includes(first.id)) {
            check.fails = false;
            throw new Error("disk");
          }
          return has(path);
        };
      },
    });
    let page: Store | undefined;
    const computer = await start(ben, {
      isUnmetered: true,
      drives,
      // An open page lists the album again on every change.
      onChanged: ({ cause }) => void (cause !== "deleted" && page?.list({ all: true })),
    });
    await computer.store.list({ all: true });
    await kept(computer, 1);
    check.fails = true;
    if (hasPage) page = computer.store;
    await addPhoto(adaStore, "second.jpg");
    await expect.poll(() => check.fails, { timeout: 10_000 }).toBe(false);
    expect((await adaStore.remove(first.id, folderId))[0]).toBeNull();
    await sleep(TWO_LISTINGS_MS);
    return computer;
  }

  it("is told to the next page, not to nobody", async () => {
    const computer = await computerLookingAgain({ hasPage: false });
    expect(computer.toldDeleted()).toEqual([]);
    await computer.store.list({ all: true });
    await expect.poll(computer.toldDeleted).toEqual(["first.jpg"]);
  }, 30_000);

  it("is told once to a page that is open", async () => {
    const computer = await computerLookingAgain({ hasPage: true });
    expect(computer.toldDeleted()).toEqual(["first.jpg"]);
  }, 30_000);

  /** Which later listing is the first that can read Ada's drive after her delete. */
  type FoundBy = "keepAll" | "retry";

  /**
   * Ada deletes `first.jpg`, but each listing that follows cannot read her drive, until `foundBy`
   * lists. The look whether `second.jpg` is still here keeps failing, so there is always a next retry.
   */
  async function deletedUnseen({ hasPage, foundBy }: { hasPage: boolean; foundBy: FoundBy }) {
    const { adaStore, ben, shareKey, first, folderId } = await albumOfAda();
    const second = await addPhoto(adaStore, "second.jpg");
    /** `removes`: "remove" changes since her drive could be read again. */
    const seen = { pageLists: 0, removes: 0, failedLooks: 0 };
    let isUnreadable = () => false;
    let isLookFailing = false;
    const drives = withChangedDrive(ben, {
      key: shareKey,
      change(drive) {
        const list = drive.list.bind(drive);
        drive.list = (...args: Parameters<typeof list>) => {
          if (isUnreadable() && args[0].startsWith("/photos")) throw new Error("disk");
          return list(...args);
        };
        const has = drive.has.bind(drive);
        drive.has = async (path) => {
          if (!isLookFailing || !path.includes(second.id)) return has(path);
          seen.failedLooks += 1;
          throw new Error("disk");
        };
      },
    });
    let page: Store | undefined;
    const computer = await start(ben, {
      isUnmetered: true,
      drives,
      onChanged({ cause }) {
        if (cause === "remove" && !isUnreadable()) seen.removes += 1;
        // The changes an open page lists no photos for.
        if (["deleted", "dropped", "pictures", "presence"].includes(cause) || !page) return;
        seen.pageLists += 1;
        void page.list({ all: true });
      },
    });
    await computer.store.list({ all: true });
    await kept(computer, 2);
    await sleep(TWO_LISTINGS_MS);
    if (foundBy === "retry") {
      await computer.store.setKeepAll({ folderId, isOn: false, mobileData: false });
      isLookFailing = true;
    }
    await computer.store.list({ all: true });
    if (hasPage) page = computer.store;
    const lists = computer.count("keepAll.list");
    let isRetryNext = false;
    isUnreadable = () =>
      foundBy === "retry" ? !isRetryNext : computer.count("keepAll.list") === lists;
    seen.removes = 0;
    fakeWaits();
    expect((await adaStore.remove(first.id, folderId))[0]).toBeNull();
    if (foundBy === "keepAll") {
      await expect.poll(() => computer.count("keepAll.list"), { timeout: 10_000 }).toBe(lists + 1);
    } else {
      // Every listing the delete itself starts has ended.
      await sleep(TWO_LISTINGS_MS);
      expect(computer.toldDeleted()).toEqual([]);
      isRetryNext = true;
    }
    const looks = seen.failedLooks;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    if (foundBy === "retry") expect(seen.failedLooks).toBeGreaterThan(looks);
    return { computer, seen };
  }

  it.each<FoundBy>(["retry", "keepAll"])(
    "is told once to a page that is open, when only the later listing finds it (%s)",
    async (foundBy) => {
      const { computer, seen } = await deletedUnseen({ hasPage: true, foundBy });
      await expect.poll(computer.toldDeleted).toEqual(["first.jpg"]);
      expect(seen.removes).toBe(1);
      const { pageLists } = seen;
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(computer.toldDeleted()).toEqual(["first.jpg"]);
      expect(seen.removes).toBe(1);
      expect(seen.pageLists).toBe(pageLists);
    },
    40_000,
  );

  it.each<FoundBy>(["retry", "keepAll"])(
    "waits for the next page when only a later listing finds it (%s)",
    async (foundBy) => {
      const { computer } = await deletedUnseen({ hasPage: false, foundBy });
      expect(computer.toldDeleted()).toEqual([]);
      await computer.store.list({ all: true });
      await expect.poll(computer.toldDeleted).toEqual(["first.jpg"]);
    },
    40_000,
  );
});
