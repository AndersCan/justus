/** A Remove cut short after any of its writes is finished at the next start, and an ask through the old link stays silent. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore, PhotoError, type PhotoStore } from "../src/photo-store.ts";
import type { SyncStatus } from "./p2p-scenarios.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  type FakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";

type Member = SyncStatus["members"][number];

interface Disk {
  /** The writes that reached the disk since counting began. */
  done: string[];
  /** After this many writes every further one fails, as when the app was killed there. */
  allowed: number;
}

/** Whether one more write may reach the disk; counts it when it does. */
function writes(disk: Disk, name: string): boolean {
  if (disk.done.length >= disk.allowed) return false;
  disk.done.push(name);
  return true;
}

/** The phone's saved state is written through `disk`. */
function savingTo(deps: FakeStoreDeps, disk: Disk): FakeStoreDeps {
  const fs: FakeStoreDeps["fs"] = Object.create(deps.fs);
  fs.renameSync = (from: string, to: string) => {
    // Only `justus.json` is counted: its good copy and other files say nothing about the Remove.
    const isState = to.endsWith("justus.json");
    const isKilled = isState ? !writes(disk, "state") : disk.done.length >= disk.allowed;
    if (isKilled) throw new Error("the app was killed");
    deps.fs.renameSync(from, to);
  };
  return { ...deps, fs };
}

async function albumDrive(deps: FakeStoreDeps, shareKey: string) {
  const [failed, drive] = await deps.drives.open(shareKey, {
    albumKey: albumKeyFor(deps, { driveKey: shareKey }),
  });
  if (failed) throw failed;
  return drive;
}

/** The files of the album drive are written through `disk`. */
async function guardAlbum(deps: FakeStoreDeps, options: { shareKey: string; disk: Disk }) {
  const drive = await albumDrive(deps, options.shareKey);
  const put = drive.put.bind(drive);
  drive.put = (...file: Parameters<typeof put>) =>
    writes(options.disk, file[0]) ? put(...file) : Promise.reject(new Error("the app was killed"));
}

function savedAlbum(deps: FakeStoreDeps) {
  const text = String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
  return JSON.parse(text).folders[0];
}

function identityOf(store: PhotoStore): string {
  return (store.debugState() as { identityDrive: string }).identityDrive;
}

async function trip() {
  const hub = createFakeHub();
  function phone(deviceName: string): FakeStoreDeps {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  }
  const disk: Disk = { done: [], allowed: Infinity };
  const plain = phone("Ada");
  const ada = createPhotoStore(savingTo(plain, disk));
  const ben = createPhotoStore(phone("Ben"));
  await Promise.all([ada.ready(), ben.ready()]);
  const [failed, created] = await ada.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey } = created.folder;
  const code = created.folder.invite?.code ?? "";
  const linkEnd = Date.now() + 60 * 60_000;
  expect((await ada.saveInviteLink(id, linkEnd))[0]).toBeNull();
  const benKey = await joinAsMember(ada, id, ben, shareKey);
  const benId = identityOf(ben);
  await expect.poll(() => savedAlbum(plain).notes?.[benId]?.state, { timeout: 5_000 }).toBe("in");
  await new Promise((resolve) => setTimeout(resolve, 300));
  await guardAlbum(plain, { shareKey, disk });
  disk.done = [];
  return { plain, ada, ben, benId, benKey, id, shareKey, code, linkEnd, disk };
}

async function readAlbumFile(deps: FakeStoreDeps, options: { shareKey: string; path: string }) {
  const drive = await albumDrive(deps, options.shareKey);
  const text = await drive.readSmall(options.path, 65_536);
  return text === undefined ? undefined : JSON.parse(text);
}

/** After the mark, each list, each note and each save between them; the last ones are after the Remove answered. */
const STEPS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

for (const step of STEPS) {
  it(`a Remove killed after its write ${step} is finished at the next start`, async () => {
    const made = await trip();
    const { plain, ada, ben, benId, benKey, id, shareKey, code, linkEnd, disk } = made;
    disk.allowed = step;
    const before = Date.now();
    await ada.removeMember(id, benKey).catch(() => undefined);
    await ada.close();
    const deps = restarted(plain);
    const again = createPhotoStore(deps);
    await again.ready();

    await expect
      .poll(() => savedAlbum(deps).notes?.[benId]?.state, { timeout: 10_000 })
      .toBe("out");
    await expect.poll(() => savedAlbum(deps).moveOwed, { timeout: 5_000 }).toBeUndefined();
    const album = savedAlbum(deps);
    expect(album.unknownRemovals).toBeUndefined();
    expect(album.removals[benId]).toMatchObject({ name: "Ben" });
    expect(album.removals[benId].at).toBeGreaterThanOrEqual(before);
    const removed = await readAlbumFile(deps, { shareKey, path: "/removed-people.json" });
    expect(removed.people).toEqual([
      { key: benKey, identity: benId, counter: album.notes[benId].counter },
    ]);
    const members = await readAlbumFile(deps, { shareKey, path: "/members.json" });
    expect(Object.keys(members.members)).not.toContain(benKey);
    // An ask through the link from before the Remove: the Admin hears nothing of it.
    await expect
      .poll(async () => (await ben.folders()).folders[0]?.notice?.kind, { timeout: 5_000 })
      .toBe("removed");
    const owner = identityOf(again);
    await ben.ask({ code, owner, linkEnd });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await again.requests()).requests).toEqual([]);
    // One through a link from after it is heard, so the silence above is the rule and not a lost ask.
    const newEnd = linkEnd + 60_000;
    expect((await again.saveInviteLink(id, newEnd))[0]).toBeNull();
    await ben.ask({ code, owner, linkEnd: newEnd });
    await expect
      .poll(async () => (await again.requests()).requests.length, { timeout: 5_000 })
      .toBe(1);
    await Promise.all([again.close(), ben.close()]);
  }, 40_000);
}

it("the code of someone whose Remove is unfinished lets nobody in, and the Remove is finished", async () => {
  const { plain, ada, ben, benId, benKey, id, shareKey, disk } = await trip();
  // The list is written, the removed note is not.
  disk.allowed = 2;
  expect((await ada.removeMember(id, benKey))[0]).not.toBeNull();
  disk.allowed = Infinity;
  await ada.setActive(id);

  expect((await ada.enroll(benKey))[0]).not.toBeNull();
  await ada.close();
  const deps = restarted(plain);
  const again = createPhotoStore(deps);
  await again.ready();

  await expect.poll(() => savedAlbum(deps).notes[benId]?.state, { timeout: 10_000 }).toBe("out");
  const members = await readAlbumFile(deps, { shareKey, path: "/members.json" });
  expect(Object.keys(members.members)).not.toContain(benKey);
  await Promise.all([again.close(), ben.close()]);
}, 30_000);

it("a removed person's code does not let them in again: that takes an invite link", async () => {
  const { plain, ada, ben, benId, benKey, id, shareKey } = await trip();
  // From here on the Admin's phone can tell whose phone has this code.
  async function personWithCode() {
    const { members } = await ada.status();
    return members.find(({ key }: Member) => key === benKey)?.identity;
  }
  await expect.poll(personWithCode, { timeout: 10_000 }).toBe(benId);
  expect((await ada.removeMember(id, benKey))[0]).toBeNull();
  const out = savedAlbum(plain).notes[benId];
  expect(out.state).toBe("out");
  await ada.setActive(id);

  expect((await ada.enroll(benKey))[0]?.code).toBe(PhotoError.PHONE_CODE_UNKNOWN);

  const album = savedAlbum(plain);
  expect(album.notes[benId]).toEqual(out);
  expect([album.invited, album.offerOwed]).toEqual([undefined, undefined]);
  const members = await readAlbumFile(plain, { shareKey, path: "/members.json" });
  expect(Object.keys(members.members)).not.toContain(benKey);
  await Promise.all([ada.close(), ben.close()]);
}, 30_000);
