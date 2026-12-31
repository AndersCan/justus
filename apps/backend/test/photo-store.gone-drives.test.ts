/** The start clears other people's drives of an album put away, once; a join while it runs keeps its album whole. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import type { StoredDrive } from "../src/ports/drive-store.ts";
import type { P2pEvent } from "../src/p2p-log.ts";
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
/** The start's pass is over: it looked at every record, or it was not allowed to run. */
const PASS_OVER = new Set(["gone.drives.end", "gone.drives.blocked"]);
const shown = { isUnchecked: true, lastCopies: 9 };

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

interface SavedFolder {
  name: string;
  driveKey?: string;
  keyring?: string;
  albumKeys: { key: string }[];
}

/** The saved state of a phone with one album. */
interface SavedPhone {
  folders: [SavedFolder];
  gone?: object[];
}

/** Rewrites the saved state of a stopped phone. */
function editSaved(deps: FakeStoreDeps, edit: (saved: SavedPhone) => void): void {
  const file = join(deps.storageDir, "justus.json");
  const saved: SavedPhone = JSON.parse(String(deps.fs.readFileSync(file, "utf8")));
  edit(saved);
  deps.fs.writeFileSync(file, JSON.stringify(saved));
}

/** What this phone logs from its next start on. */
function eventsOf({ deps }: Phone): string[] {
  const events: string[] = [];
  deps.log = ({ event }: P2pEvent) => {
    events.push(event);
  };
  return events;
}

function sorted(keys: string[]): string[] {
  return keys.toSorted((x, y) => x.localeCompare(y));
}

/** A notice left behind under another share key, with the album keys of an album that is still on the phone. */
function noticeWithKeysOf(folder: SavedFolder) {
  return {
    id: "ab".repeat(16),
    name: folder.name,
    shareKey: "cd".repeat(32),
    kind: "waitingForAdminToSeeYouLeft",
    people: [],
    albumKeys: structuredClone(folder.albumKeys),
    at: Date.now(),
  };
}

async function othersOnDisk(who: Phone, albumKey: Uint8Array): Promise<string[]> {
  const drives: StoredDrive[] = await who.deps.drives.drivesUnder(albumKey);
  return drives.flatMap(({ key, isOwn }) => (isOwn ? [] : key));
}

/**
 * Dora leaves the album, and the copies of these drives that her phone holds are put back after the leave, as an older
 * version left them: the start after the leave is the one that clears them. Her phone is off then.
 */
async function leaveKeepingDrives(who: Phone, keys: string[]): Promise<Phone> {
  await turnOff(who);
  const dora = await turnOn(who, { devices: true });
  const { replicas } = dora.node;
  const leftovers = keys.map((key) => {
    const replica = replicas.get(key);
    if (!replica) throw new Error("Dora's phone does not have this drive");
    return { key, replica };
  });
  const [folder] = (await dora.store.folders()).folders;
  expect((await dora.store.leaveAlbum(folder?.id ?? "", shown))[0]).toBeNull();
  await expect.poll(() => keys.some((key) => replicas.has(key)), WAIT).toBe(false);
  await turnOff(dora);
  for (const { key, replica } of leftovers) replicas.set(key, replica);
  return dora;
}

/** Dora left and her phone still has Cleo's drive. Every phone is off, and the record of the leave waits. */
async function leftAndStopped() {
  const album = await withCleo();
  const { ada, cleo, cleoKey } = album;
  const dora = await leaveKeepingDrives(album.dora, [cleoKey]);
  await Promise.all([ada, cleo].map(turnOff));
  return { ...album, dora };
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
  const events = eventsOf(first);
  const second = await turnOn(first, {
    devices: true,
    beforeScan: (albumKey: Uint8Array) => {
      scanned.push(Buffer.from(albumKey).toString("hex"));
      return Promise.resolve();
    },
  });
  await second.store.ready();
  expect(savedGone(second.deps)).toEqual([flagged]);
  await expect.poll(() => events, WAIT).toContain("gone.drives.end");
  expect(scanned).toEqual([]);
  await turnOff(second);
}, 60_000);

it("a start whose own drive key cannot be read clears nothing and keeps the record unflagged", async () => {
  const { ada, dora, cleo, albumKey } = await leftAndStopped();
  const purging: string[] = [];
  const events = eventsOf(dora);
  const again = await turnOn(dora, {
    devices: true,
    noOwnKey: true,
    beforePurge: (key: string) => {
      purging.push(key);
      return Promise.resolve();
    },
  });
  await expect.poll(() => events, WAIT).toContain("gone.drives.end");
  expect(purging).toEqual([]);
  expect(savedGone(again.deps)).toEqual([
    { id: expect.any(String), kind: "waitingForAdminToSeeYouLeft" },
  ]);
  expect((await othersOnDisk(again, albumKey)).length).toBeGreaterThan(0);
  await Promise.all([ada, cleo, again].map(turnOff));
}, 60_000);

it("a record of an album this phone is in again is not scanned, and its drives stay", async () => {
  const { ada, dora, cleo, shareKey, cleoKey, albumKey } = await withCleo();
  await Promise.all([ada, dora, cleo].map(turnOff));
  // A notice left behind under another share key, with the album keys of a folder Dora is in again.
  editSaved(dora.deps, (saved) => {
    const [folder] = saved.folders;
    saved.gone = [noticeWithKeysOf(folder)];
  });
  const scanned: string[] = [];
  const purging: string[] = [];
  const events = eventsOf(dora);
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
  await expect.poll(() => events, WAIT).toContain("gone.drives.end");
  expect(scanned).toEqual([]);
  expect(purging).toEqual([]);
  expect(savedGone(again.deps).some((g) => g.drivesCleared)).toBe(false);
  expect(sorted(await othersOnDisk(again, albumKey))).toEqual(sorted([cleoKey, shareKey]));
  await Promise.all([ada, cleo, again].map(turnOff));
}, 60_000);

it("a start with a saved album key that cannot be read purges nothing and flags nothing", async () => {
  const { ada, dora, cleo, shareKey, cleoKey, albumKey } = await withCleo();
  await Promise.all([ada, dora, cleo].map(turnOff));
  editSaved(dora.deps, (saved) => {
    const [folder] = saved.folders;
    saved.gone = [noticeWithKeysOf(folder)];
    folder.albumKeys = folder.albumKeys.map((k) => ({ ...k, key: "broken" }));
    // With the real keyring the phone reads the album's keys again before the purge, and the album is known by them.
    folder.keyring = "ee".repeat(32);
  });
  const purging: string[] = [];
  const events = eventsOf(dora);
  const again = await turnOn(dora, {
    devices: true,
    beforePurge: (key: string) => {
      purging.push(key);
      return Promise.resolve();
    },
  });
  await again.store.ready();
  await expect.poll(() => events.filter((event) => PASS_OVER.has(event)), WAIT).toHaveLength(1);
  expect(purging).toEqual([]);
  expect(savedGone(again.deps).some((g) => g.drivesCleared)).toBe(false);
  expect(sorted(await othersOnDisk(again, albumKey))).toEqual(sorted([cleoKey, shareKey]));
  expect(events).toContain("gone.drives.blocked");
  await Promise.all([ada, cleo, again].map(turnOff));
}, 60_000);

it("a start with a saved folder record that cannot be read at load purges nothing and flags nothing", async () => {
  const { ada, dora, cleo, shareKey, cleoKey, albumKey } = await withCleo();
  await Promise.all([ada, dora, cleo].map(turnOff));
  editSaved(dora.deps, (saved) => {
    const [folder] = saved.folders;
    saved.gone = [noticeWithKeysOf(folder)];
    delete folder.driveKey;
  });
  const purging: string[] = [];
  const events = eventsOf(dora);
  const again = await turnOn(dora, {
    devices: true,
    beforePurge: (key: string) => {
      purging.push(key);
      return Promise.resolve();
    },
  });
  await again.store.ready();
  await expect.poll(() => events.filter((event) => PASS_OVER.has(event)), WAIT).toHaveLength(1);
  expect(purging).toEqual([]);
  expect(savedGone(again.deps).some((g) => g.drivesCleared)).toBe(false);
  expect(sorted(await othersOnDisk(again, albumKey))).toEqual(sorted([cleoKey, shareKey]));
  // The rest of the saved state was read, without the album.
  expect((await again.store.folders()).folders).toEqual([]);
  expect(events).toContain("gone.drives.blocked");
  await Promise.all([ada, cleo, again].map(turnOff));
}, 60_000);

/** One start of a phone: the drives it purged, what it logged, and the phone running. */
async function startLoggingPurge(who: Phone) {
  const purging: string[] = [];
  const events = eventsOf(who);
  const again = await turnOn(who, {
    devices: true,
    beforePurge: (key: string) => {
      purging.push(key);
      return Promise.resolve();
    },
  });
  await again.store.ready();
  await expect.poll(() => events.filter((event) => PASS_OVER.has(event)), WAIT).toHaveLength(1);
  return { again, purging, events };
}

it("a saved folder record that cannot be read blocks the purge on the next start too, once a save has dropped it", async () => {
  const { ada, dora, cleo, shareKey, cleoKey, albumKey } = await withCleo();
  await Promise.all([ada, dora, cleo].map(turnOff));
  editSaved(dora.deps, (saved) => {
    const [folder] = saved.folders;
    saved.gone = [noticeWithKeysOf(folder)];
    delete folder.driveKey;
  });
  async function outcome(run: Awaited<ReturnType<typeof startLoggingPurge>>) {
    return {
      purged: run.purging,
      passLog: run.events.filter((event) => PASS_OVER.has(event)),
      onDisk: sorted(await othersOnDisk(run.again, albumKey)),
    };
  }
  const expected = {
    purged: [],
    passLog: ["gone.drives.blocked"],
    onDisk: sorted([cleoKey, shareKey]),
  };
  const first = await startLoggingPurge(dora);
  expect(await outcome(first)).toEqual(expected);
  await turnOff(first.again);
  const second = await startLoggingPurge(first.again);
  expect(await outcome(second)).toEqual(expected);
  expect(savedGone(second.again.deps).some((g) => g.drivesCleared)).toBe(false);
  await turnOff(second.again);
  await turnOff(ada);
  await turnOff(cleo);
}, 60_000);

/** Dora left, and her phone still has the drives of both Cleo and Eve when it starts again. */
async function leftWithTwoDrives() {
  const album = await withCleo();
  const { hub, ada, cleo, id, shareKey, cleoKey, albumKey } = album;
  const eve = phone(hub, "Eve");
  await eve.store.ready();
  const eveKey = await joinAsMember(ada.store, id, eve.store, shareKey);
  await eve.store.addBytes("eve.jpg", new Uint8Array([7, 8]));
  await expect.poll(() => photosOn(album.dora), WAIT).toEqual(["cleo.jpg", "dora.jpg", "eve.jpg"]);
  const dora = await leaveKeepingDrives(album.dora, [cleoKey, eveKey]);
  await Promise.all([ada, cleo, eve].map(turnOff));
  return { ada, dora, cleo, id, shareKey, cleoKey, eveKey, albumKey };
}

it("a join while the start purges waits for the purge in flight, and no other drive is purged", async () => {
  const { ada, dora, id, shareKey, cleoKey, eveKey, albumKey } = await leftWithTwoDrives();
  const { open, opened } = gate();
  const purging: string[] = [];
  const events = eventsOf(dora);
  // Hold the first purge the start makes. The leave's own purge of Ada's drive goes on.
  const again = await turnOn(dora, {
    devices: true,
    beforePurge: async (key: string) => {
      if (key === shareKey) return;
      purging.push(key);
      await opened;
    },
  });
  await expect.poll(() => purging, WAIT).toHaveLength(1);

  // Ada comes back and lets Dora in again while that purge is held.
  const adaAgain = await turnOn(ada, { devices: true });
  await askThroughNewLink(again, { admin: adaAgain, albumId: id });
  await acceptAsk(adaAgain, { albumId: id });
  await expect.poll(() => events, WAIT).toContain("join.waitsForPurge");
  expect((await again.store.folders()).folders).toEqual([]);
  open();
  await expect.poll(async () => (await again.store.folders()).folders.length, WAIT).toBe(1);
  await expect.poll(() => events, WAIT).toContain("gone.drives.end");
  // Dora is in the album again: the drive the start did not get to stays.
  expect(purging).toHaveLength(1);
  const [kept = ""] = [cleoKey, eveKey].filter((key) => !purging.includes(key));
  expect(await othersOnDisk(again, albumKey)).toEqual(expect.arrayContaining([shareKey, kept]));
  await Promise.all([adaAgain, again].map(turnOff));
}, 60_000);

it("a join fails when the purge in flight does not end in time, and opens nothing", async () => {
  const { dora, shareKey, cleoKey } = await leftAndStopped();
  const { open, opened } = gate();
  const purging: string[] = [];
  dora.deps.driveOpenTimeoutMs = 50;
  const again = await turnOn(dora, {
    devices: true,
    beforePurge: async (key: string) => {
      purging.push(key);
      await opened;
    },
  });
  await expect.poll(() => purging, WAIT).toEqual([cleoKey]);
  const [error] = await again.store.join(shareKey, "Trip");
  expect(error?.message).toBe("Cannot open album: an old copy is still being deleted");
  expect((await again.store.folders()).folders).toEqual([]);
  open();
  await turnOff(again);
}, 60_000);

it("albums that open twice at the start purge the drives once", async () => {
  const { dora, cleoKey } = await leftAndStopped();
  const { open, opened } = gate();
  const purging: string[] = [];
  let scans = 0;
  dora.deps.identityRetryMs = 10;
  const events = eventsOf(dora);
  const again = await turnOn(dora, {
    devices: true,
    identityFailsOnce: true,
    beforeScan: () => {
      scans += 1;
      return Promise.resolve();
    },
    beforePurge: async (key: string) => {
      purging.push(key);
      await opened;
    },
  });
  await expect.poll(() => events.filter((e) => e === "gone.drives.start"), WAIT).toHaveLength(2);
  open();
  await expect.poll(() => savedGone(again.deps), WAIT).toEqual([flagged]);
  expect(scans).toBe(1);
  expect(purging).toEqual([cleoKey]);
  await turnOff(again);
}, 60_000);
