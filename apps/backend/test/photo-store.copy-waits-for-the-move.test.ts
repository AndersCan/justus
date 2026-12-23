/**
 * A copy between albums waits while a member's phone is still catching up with an album's new
 * drives. Stop, Delete of the other album, Leave and closing the app each end that wait.
 */
import { expect, it } from "vite-plus/test";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { startMove } from "./fakes/move-album.ts";

type Hub = ReturnType<typeof createFakeHub>;
type PhoneDeps = ReturnType<typeof fakeStoreDeps>;

/** Holds the first write or copy to a drive the phone did not have before the move, until `release`. */
interface Gate {
  hold(): Promise<void>;
  reached: Promise<void>;
  release(): void;
}

function holdFirstWrite(): Gate {
  let release = (): void => {};
  let reach = (): void => {};
  let taken = false;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  return {
    async hold() {
      if (taken) return;
      taken = true;
      reach();
      await released;
    },
    reached,
    release,
  };
}

/** Drives opened before the move are not held; any other drive waits at its first write or copy. */
interface Recorder {
  oldDrives: Set<string>;
  gate?: Gate;
}

function watchDrive(drive: Drive, rec: Recorder): void {
  if (rec.gate === undefined) rec.oldDrives.add(drive.key);
  const put = drive.put.bind(drive);
  const copyTo = drive.copyTo.bind(drive);
  drive.put = async (...args: Parameters<typeof put>) => {
    if (!rec.oldDrives.has(drive.key)) await rec.gate?.hold();
    return put(...args);
  };
  drive.copyTo = async (...args: Parameters<typeof copyTo>) => {
    const [, target] = args;
    if (!rec.oldDrives.has(target.key)) await rec.gate?.hold();
    return copyTo(...args);
  };
}

function recordingDrives(deps: PhoneDeps, rec: Recorder): DriveStore {
  const drives: DriveStore = Object.create(deps.drives);
  drives.open = async (key, options) => {
    const opened = await deps.drives.open(key, options);
    if (opened[1]) watchDrive(opened[1], rec);
    return opened;
  };
  return drives;
}

function phone(hub: Hub, deviceName: string, rec?: Recorder) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ hub, node, deviceName, server, videoSwitch: "on" });
  const drives = rec ? recordingDrives(deps, rec) : deps.drives;
  const store = createPhotoStore({ ...deps, drives });
  return { deps, store };
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  await expect.poll(done, { timeout: 15_000, interval: 20 }).toBe(true);
}

/** Ada made the album and Ben joined it; Ben has one photo on the old drives. */
async function albumWithBen() {
  const hub = createFakeHub();
  const benRec: Recorder = { oldDrives: new Set() };
  const ada = phone(hub, "Ada");
  const ben = phone(hub, "Ben", benRec);
  await ada.store.ready();
  await ben.store.ready();
  const [, created] = await ada.store.createFolder("Trip");
  if (!created) throw new Error("album not created");
  const folderId = created.folder.id;
  const code = created.folder.invite?.code;
  if (code === undefined) throw new Error("no invite");
  await ben.store.ask({
    code,
    owner: (ada.store.debugState() as { identityDrive: string }).identityDrive,
  });
  let benKey = "";
  await until(async () => {
    benKey = (await ada.store.requests()).requests[0]?.requesterKey ?? "";
    return benKey !== "";
  });
  expect((await ada.store.respond(folderId, benKey, true, "member"))[0]).toBeNull();
  await until(async () => (await ben.store.folders()).folders.length === 1);
  const benFolderId = (await ben.store.folders()).folders[0]?.id ?? "";
  await ada.store.setActive(folderId);
  await ben.store.setActive(benFolderId);
  await ben.store.addBytes("ben.jpg", new Uint8Array([1, 2, 3]));
  return { ada, ben, benRec, folderId, benFolderId };
}

/** Ada's phone moves the album; Ben's own photo is then held while it goes to the new drives. */
async function benCatchingUp(album: Awaited<ReturnType<typeof albumWithBen>>) {
  const gate = holdFirstWrite();
  album.benRec.gate = gate;
  const before = await startMove(album.ada, { folderId: album.folderId });
  await until(async () => (await album.ben.store.folders()).folders[0]?.shareKey !== before);
  await gate.reached;
  return gate;
}

/** A copy from a new album of Ben's to his album, which waits for the album's new drives. */
async function startWaiting(album: Awaited<ReturnType<typeof albumWithBen>>) {
  const [, fresh] = await album.ben.store.createFolder("Another trip");
  if (!fresh) throw new Error("album not created");
  let isOver = false;
  const waiting = album.ben.store
    .copyTo("no-photo", {
      fromFolderId: fresh.folder.id,
      toFolderId: album.benFolderId,
      jobId: "waits",
    })
    .finally(() => {
      isOver = true;
    });
  return { waiting, fromFolderId: fresh.folder.id, isOver: () => isOver };
}

async function settleWithin<T>(waiting: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("the copy did not end within 2 s")), 2_000);
  });
  try {
    return await Promise.race([waiting, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it("Stop, Delete of the other album and Leave end the wait of a copy for an album's new drives", async () => {
  const album = await albumWithBen();
  const gate = await benCatchingUp(album);

  const first = await startWaiting(album);
  await pause(300);
  expect(first.isOver()).toBe(false);
  void album.ben.store.cancelAddVideo("waits");
  const [stopped] = await settleWithin(first.waiting);
  expect(stopped?.code).toBe(PhotoError.REQUEST_CANCELLED);

  const second = await startWaiting(album);
  await pause(300);
  expect(second.isOver()).toBe(false);
  void album.ben.store.deleteAlbum(second.fromFolderId);
  const [deleted] = await settleWithin(second.waiting);
  expect(deleted?.code).toBe(PhotoError.NOT_FOUND);

  const third = await startWaiting(album);
  await pause(300);
  expect(third.isOver()).toBe(false);
  void album.ben.store.leaveAlbum(album.benFolderId);
  const [left] = await settleWithin(third.waiting);
  expect(left).not.toBeNull();

  gate.release();
  await Promise.all([album.ada.store.close(), album.ben.store.close()]);
}, 60_000);

it("closing the app ends the wait of a copy for an album's new drives", async () => {
  const album = await albumWithBen();
  const gate = await benCatchingUp(album);

  const waiting = await startWaiting(album);
  await pause(300);
  expect(waiting.isOver()).toBe(false);
  void album.ben.store.close();
  const [error] = await settleWithin(waiting.waiting);
  expect(error).not.toBeNull();

  gate.release();
  await album.ada.store.close();
}, 60_000);
