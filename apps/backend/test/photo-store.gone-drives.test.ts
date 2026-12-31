/** The start clears other people's drives of an album put away, once; a join while it runs keeps its album whole. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import type { StoredDrive } from "../src/ports/drive-store.ts";
import type { FakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import { albumKeyFor } from "./fakes/fake-world.ts";
import { gate } from "./fakes/late-files.ts";
import {
  acceptAsk,
  askThroughNewLink,
  doraWithAPhoto,
  phone,
  type Phone,
  photosOn,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const WAIT = { timeout: 15_000 };
/** The record of Dora's leave, kept until the Admin sees it; flagged once its drives are cleared. */
const flagged = {
  id: expect.any(String),
  kind: "waitingForAdminToSeeYouLeft",
  drivesCleared: true,
};
const shown = { isUnchecked: true, lastCopies: 9 } as const;

/** Cleo is in the album too, and Dora's phone has a photo of hers. */
async function withCleo() {
  const album = await doraWithAPhoto();
  const { hub, ada, dora, id, shareKey } = album;
  const cleo = phone(hub, "Cleo");
  await cleo.store.ready();
  const cleoKey = await joinAsMember(ada.store, id, cleo.store, shareKey);
  await cleo.store.addBytes("cleo.jpg", new Uint8Array([5, 6]));
  await expect.poll(() => photosOn(dora), WAIT).toEqual(["cleo.jpg", "dora.jpg"]);
  const albumKey = albumKeyFor(dora.deps, { driveKey: shareKey });
  if (!albumKey) throw new Error("Dora's phone has no key of the album");
  return { ...album, cleo, cleoKey, albumKey };
}

interface SavedGone {
  id: string;
  kind: string;
  drivesCleared?: true;
}

function savedGone(deps: FakeStoreDeps): SavedGone[] {
  const file = join(deps.storageDir, "justus.json");
  const saved: SavedGone[] = JSON.parse(String(deps.fs.readFileSync(file, "utf8"))).gone ?? [];
  return saved.map(({ id, kind, drivesCleared }) => ({ id, kind, drivesCleared }));
}

/** Rewrites the saved state of a stopped phone. */
function editSaved(deps: FakeStoreDeps, edit: (saved: any) => void): void {
  const file = join(deps.storageDir, "justus.json");
  const saved = JSON.parse(String(deps.fs.readFileSync(file, "utf8")));
  edit(saved);
  deps.fs.writeFileSync(file, JSON.stringify(saved));
}

async function othersOnDisk(who: Phone, albumKey: Uint8Array): Promise<string[]> {
  const drives: StoredDrive[] = await who.deps.drives.drivesUnder(albumKey);
  return drives.flatMap(({ key, isOwn }) => (isOwn ? [] : key));
}

/**
 * Dora leaves the album, and the copy of Cleo's drive that her phone holds is put back after the leave, as an older
 * version left it: the start after the leave is the one that clears it. Every phone then stops, and the record waits.
 */
async function leftAndStopped() {
  const album = await withCleo();
  const { ada, cleo, id, shareKey, cleoKey, albumKey } = album;
  await turnOff(album.dora);
  const dora = await turnOn(album.dora, { devices: true });
  const leftover = dora.node.replicas.get(cleoKey);
  if (!leftover) throw new Error("Dora's phone has no drive of Cleo's");
  const [folder] = (await dora.store.folders()).folders;
  expect((await dora.store.leaveAlbum(folder?.id ?? "", shown))[0]).toBeNull();
  await expect.poll(() => dora.node.replicas.has(cleoKey), WAIT).toBe(false);
  await Promise.all([ada, dora, cleo].map(turnOff));
  dora.node.replicas.set(cleoKey, leftover);
  return { ada, dora, cleo, id, shareKey, cleoKey, albumKey };
}

it("the start after the leave clears the others' drives and flags the record", async () => {
  const { ada, dora, cleo, shareKey, albumKey } = await leftAndStopped();
  const again = await turnOn(dora, { devices: true });
  await expect.poll(() => savedGone(again.deps), WAIT).toEqual([flagged]);
  expect(await othersOnDisk(again, albumKey)).toEqual([shareKey]);
  await Promise.all([ada, cleo, again].map(turnOff));
}, 60_000);

it("a later start does not scan a record whose drives are cleared", async () => {
  const { ada, dora, cleo } = await leftAndStopped();
  const first = await turnOn(dora, { devices: true });
  await expect.poll(() => savedGone(first.deps), WAIT).toEqual([flagged]);
  await Promise.all([ada, cleo, first].map(turnOff));

  // The record is still here, flagged: the next start must not look at its album again.
  const scanned: string[] = [];
  const second = await turnOn(first, {
    devices: true,
    beforeScan: (albumKey: Uint8Array) => {
      scanned.push(Buffer.from(albumKey).toString("hex"));
      return Promise.resolve();
    },
  });
  await second.store.ready();
  expect(savedGone(second.deps)).toEqual([flagged]);
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect(scanned).toEqual([]);
  await turnOff(second);
}, 60_000);

it("a join while the start purges waits for the purge in flight and keeps its album whole", async () => {
  const { ada, dora, cleo, id, shareKey, cleoKey, albumKey } = await leftAndStopped();
  const { open, opened } = gate();
  const purging: string[] = [];
  async function beforePurge(key: string): Promise<void> {
    if (key !== cleoKey) return;
    purging.push(key);
    await opened;
  }
  // Hold the purge of Cleo's drive, the one the start makes.
  const again = await turnOn(dora, { devices: true, beforePurge });
  await expect.poll(() => purging, WAIT).toEqual([cleoKey]);

  // Ada comes back and lets Dora in again while that purge is held.
  const adaAgain = await turnOn(ada, { devices: true });
  const joined = (async () => {
    await askThroughNewLink(again, { admin: adaAgain, albumId: id });
    await acceptAsk(adaAgain, { albumId: id });
  })();
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect((await again.store.folders()).folders).toEqual([]);
  open();
  await joined;
  await expect.poll(() => photosOn(again), WAIT).toEqual(["cleo.jpg"]);
  expect(purging).toEqual([cleoKey]);
  // Dora is in the album again: Cleo's drive, which the start did not purge, stays.
  expect((await othersOnDisk(again, albumKey)).sort((x, y) => x.localeCompare(y))).toEqual(
    [cleoKey, shareKey].sort((x, y) => x.localeCompare(y)),
  );
  await Promise.all([adaAgain, cleo, again].map(turnOff));
}, 60_000);

it("a start whose own drive key cannot be read clears nothing and keeps the record unflagged", async () => {
  const { ada, dora, cleo, albumKey } = await leftAndStopped();
  const purging: string[] = [];
  const again = await turnOn(dora, {
    devices: true,
    noOwnKey: true,
    beforePurge: (key: string) => {
      purging.push(key);
      return Promise.resolve();
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect(purging).toEqual([]);
  expect(savedGone(again.deps)).toEqual([
    { id: expect.any(String), kind: "waitingForAdminToSeeYouLeft" },
  ]);
  expect((await othersOnDisk(again, albumKey)).length).toBeGreaterThan(0);
  await Promise.all([ada, cleo, again].map(turnOff));
}, 60_000);

it("a record of an album this phone is in again is not scanned, and its drives stay", async () => {
  const { ada, dora, cleo, id, shareKey, cleoKey, albumKey } = await withCleo();
  await Promise.all([ada, dora, cleo].map(turnOff));
  // A notice left behind under another share key, with the album keys of a folder Dora is in again.
  editSaved(dora.deps, (saved) => {
    const [folder] = saved.folders;
    saved.gone = [
      {
        id: "ab".repeat(16),
        name: folder?.name,
        shareKey: "cd".repeat(32),
        kind: "waitingForAdminToSeeYouLeft",
        people: [],
        albumKeys: folder?.albumKeys,
        at: Date.now(),
      },
    ];
  });
  const scanned: string[] = [];
  const purging: string[] = [];
  const again = await turnOn(dora, {
    devices: true,
    beforeScan: (key: Uint8Array) => {
      scanned.push(Buffer.from(key).toString("hex"));
      return Promise.resolve();
    },
    beforePurge: (key: string) => {
      purging.push(key);
      return Promise.resolve();
    },
  });
  await again.store.ready();
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect(scanned).toEqual([]);
  expect(purging).toEqual([]);
  expect(savedGone(again.deps).some((g) => g.drivesCleared)).toBe(false);
  expect((await othersOnDisk(again, albumKey)).sort((x, y) => x.localeCompare(y))).toEqual(
    [cleoKey, shareKey].sort((x, y) => x.localeCompare(y)),
  );
  await Promise.all([ada, cleo, again].map(turnOff));
}, 60_000);
