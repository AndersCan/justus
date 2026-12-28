/** Which phone gets whose drive when the lists are false, or only part of a change to them is here. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { DRIVE_PATH_REMOVED } from "../src/albums/removed-people.ts";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS } from "../src/membership/join.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import { joinAsMember, restarted } from "./fakes/fake-store-deps.ts";
import { createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  acceptAsk,
  askThroughNewLink,
  cutLeaveShort,
  doraInAdasAlbum,
  type Phone,
  phone,
  type Reach,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";
import { albumKeysIn } from "./p2p-scenarios.ts";

interface GivesOptions {
  to: Phone;
  /** The key of the drive. */
  drive: string;
}

function gives(from: Phone, options: GivesOptions): boolean | undefined {
  const { to, drive } = options;
  const identity = to.store.identity() ?? "";
  return from.node.mayServe?.({ identity, discoveryKey: from.deps.drives.discoveryKeyOf(drive) });
}

async function makesAlbum(admin: Phone, name: string) {
  const [failed, created] = await admin.store.createFolder(name);
  if (failed) throw new Error(failed.message);
  return created.folder;
}

interface ListOptions {
  shareKey: string;
  /** The key of the drive to put on the list. */
  drive: string;
}

/** What a changed app can do: its album's list names somebody else's drive. */
async function listsFalsely(admin: Phone, options: ListOptions): Promise<void> {
  const { shareKey, drive } = options;
  const { fs, storageDir, drives } = admin.deps;
  const state = String(fs.readFileSync(join(storageDir, "justus.json"), "utf8"));
  const [hex = ""] = albumKeysIn(state, { driveKey: shareKey });
  const albumKey = new Uint8Array(Buffer.from(hex, "hex"));
  const [error, albumDrive] = await drives.open(shareKey, { timeoutMs: 1_000, albumKey });
  if (error) throw error;
  const list = JSON.parse((await albumDrive.readSmall(DRIVE_PATH_MEMBERS, 100_000)) ?? "");
  list.members[drive] = { key: drive, name: "Somebody", addedAt: Date.now(), color: 9 };
  await albumDrive.put(DRIVE_PATH_MEMBERS, Buffer.from(JSON.stringify(list)));
}

interface LeaveOptions {
  shareKey: string;
}

async function leaves(who: Phone, options: LeaveOptions): Promise<void> {
  const { folders } = await who.store.folders();
  const album = folders.find(({ shareKey }) => shareKey === options.shareKey);
  expect((await who.store.leaveAlbum(album?.id ?? ""))[0]).toBeFalsy();
}

interface TwoAlbumsOptions {
  /** What Dora's phone can read. */
  reach: Reach;
  /** Whether Cy's drive says whose it is there. */
  isCyKnown: boolean;
}

/** Dora is in Ada's Trip with Cy, and in Ben's Bait, whose list names Cy's drive of Trip. */
async function twoAlbums(options: TwoAlbumsOptions) {
  const { reach, isCyKnown } = options;
  const hub = createFakeHub();
  const [ada, ben, cy, off] = [
    phone(hub, "Ada"),
    phone(hub, "Ben"),
    phone(hub, "Cy"),
    phone(hub, "Dora"),
  ];
  await Promise.all([ada, ben, cy, off].map(({ store }) => store.ready()));
  await turnOff(off);
  const dora = await turnOn(off, reach);
  const trip = await makesAlbum(ada, "Trip");
  const cysDrive = await joinAsMember(ada.store, trip.id, cy.store, trip.shareKey);
  if (!isCyKnown) reach.hidden = cysDrive;
  await joinAsMember(ada.store, trip.id, dora.store, trip.shareKey);
  await expect.poll(() => dora.node.replicas.has(cysDrive), { timeout: 5_000 }).toBe(true);
  const bait = await makesAlbum(ben, "Bait");
  await joinAsMember(ben.store, bait.id, dora.store, bait.shareKey);
  await listsFalsely(ben, { shareKey: bait.shareKey, drive: cysDrive });
  return { ada, ben, cy, dora, trip, bait, cysDrive };
}

// Nobody sees the leave in these tests, so it still waits after the restart.
it.each([{ isCyKnown: true }, { isCyKnown: false }])(
  "does not go by another album's list for a drive of an album this phone left (its holder known: $isCyKnown)",
  async ({ isCyKnown }) => {
    const reach: Reach = { devices: true };
    const { ada, ben, cy, dora, trip, bait, cysDrive } = await twoAlbums({ reach, isCyKnown });
    const baitToBen = { to: ben, drive: bait.shareKey };
    await expect.poll(() => gives(dora, baitToBen), { timeout: 5_000 }).toBe(true);
    await turnOff(ada);
    await leaves(dora, trip);
    await turnOff(dora);
    const again = await turnOn(dora, reach);
    // The other album's lists are read again, so its own drive goes to Ben.
    await expect.poll(() => gives(again, baitToBen), { timeout: 5_000 }).toBe(true);
    expect(gives(again, { to: ben, drive: cysDrive })).toBe(false);
    await Promise.all([ben, cy, again].map(turnOff));
  },
  30_000,
);

it("gives a drive to the album it is of again once this phone left the one that listed it falsely", async () => {
  const reach: Reach = { devices: true };
  const { ada, ben, cy, dora, bait, cysDrive } = await twoAlbums({ reach, isCyKnown: true });
  const cysToAda = { to: ada, drive: cysDrive };
  await expect.poll(() => gives(dora, cysToAda), { timeout: 5_000 }).toBe(false);
  await turnOff(ben);
  await leaves(dora, bait);
  await turnOff(dora);
  const again = await turnOn(dora, reach);
  await expect.poll(() => gives(again, cysToAda), { timeout: 5_000 }).toBe(true);
  await Promise.all([ada, cy, again].map(turnOff));
}, 30_000);

it("goes on giving the album to a new Viewer whose list is not here yet", async () => {
  const { hub, ada, dora, id, shareKey, doraId } = await doraInAdasAlbum();
  const ben = phone(hub, "Ben");
  await ben.store.ready();
  const bensDrive = await joinAsMember(ada.store, id, ben.store, shareKey);
  const bensId = ben.store.identity() ?? "";
  await expect.poll(() => savedAlbum(dora.deps).standings?.[bensId]?.name).toBe("inAlbum");
  expect(doraId).not.toBe(bensId);
  await turnOff(dora);
  const reach: Reach = { devices: true, unread: new Set([DRIVE_PATH_VIEWERS]) };
  const again = await turnOn(dora, reach);
  const isGiven = () => gives(again, { to: ben, drive: shareKey });
  await expect.poll(isGiven, { timeout: 5_000 }).toBe(true);

  expect((await ada.store.makeViewer(id, bensDrive))[0]).toBeNull();
  await turnOff(ada);
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  expect(isGiven()).toBe(true);
  await Promise.all([ben, again].map(turnOff));
}, 30_000);

function goneOn(who: Phone): unknown[] {
  const { fs, storageDir } = who.deps;
  return JSON.parse(String(fs.readFileSync(join(storageDir, "justus.json"), "utf8"))).gone ?? [];
}

interface PutAwayOptions {
  how: "leave" | "delete";
  /** Whose album goes. */
  admin: Phone;
  album: { id: string; shareKey: string };
}

/** The album goes while this phone starts, before it opens the drives of the people in it. */
async function putsAwayAtStart(who: Phone, options: PutAwayOptions): Promise<Phone> {
  const { how, admin, album } = options;
  await turnOff(who);
  if (how === "leave") cutLeaveShort(who.deps, album);
  else expect((await admin.store.deleteAlbum(album.id))[0]).toBeFalsy();
  const first = await turnOn(who, { devices: true });
  await expect.poll(() => goneOn(first).length, { timeout: 8_000 }).toBeGreaterThan(0);
  await turnOff(admin);
  await turnOff(first);
  return first;
}

it.each([{ how: "leave" }, { how: "delete" }] as const)(
  "remembers the drives of an album put away at start-up: $how",
  async ({ how }) => {
    const reach: Reach = { devices: true };
    const { ada, ben, cy, dora, trip, bait, cysDrive } = await twoAlbums({
      reach,
      isCyKnown: true,
    });
    const baitToBen = { to: ben, drive: bait.shareKey };
    await expect.poll(() => gives(dora, baitToBen), { timeout: 5_000 }).toBe(true);
    const first = await putsAwayAtStart(dora, { how, admin: ada, album: trip });
    const again = await turnOn(first, reach);
    await expect.poll(() => gives(again, baitToBen), { timeout: 5_000 }).toBe(true);
    expect(gives(again, { to: ben, drive: cysDrive })).toBe(false);
    await Promise.all([ben, cy, again].map(turnOff));
  },
  40_000,
);

it("takes somebody who left off once the bytes of the lists are here", async () => {
  const { hub, ada, dora, id, shareKey } = await doraInAdasAlbum();
  const cy = phone(hub, "Cy");
  await cy.store.ready();
  const cysDrive = await joinAsMember(ada.store, id, cy.store, shareKey);
  const cysId = cy.store.identity() ?? "";
  await expect.poll(() => savedAlbum(dora.deps).standings?.[cysId]?.name).toBe("inAlbum");
  await turnOff(dora);
  const unread = new Set([DRIVE_PATH_VIEWERS, DRIVE_PATH_REMOVED]);
  const again = await turnOn(dora, { devices: true, unread, isWithoutNotes: true });
  const isGiven = () => gives(again, { to: cy, drive: shareKey });
  await expect.poll(isGiven, { timeout: 5_000 }).toBe(true);

  await leaves(cy, { shareKey });
  const onAda = () => Object.keys(savedAlbum(ada.deps).holders ?? {});
  await expect.poll(onAda, { timeout: 8_000 }).not.toContain(cysDrive);
  // Long enough to hear of the change and read as much of it as there is.
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  expect(isGiven()).toBe(true);

  setFakeNodeConnected({ hub, node: ada.node, connected: false });
  unread.clear();
  setFakeNodeConnected({ hub, node: ada.node, connected: true });
  await expect.poll(isGiven, { timeout: 12_000 }).toBe(false);
  await Promise.all([ada, cy, again].map(turnOff));
}, 50_000);

it.each([{ how: "leave" }, { how: "delete" }] as const)(
  "gives a drive to the album it is of once one that listed it falsely went at start-up: $how",
  async ({ how }) => {
    const reach: Reach = { devices: true };
    const { ada, ben, cy, dora, bait, cysDrive } = await twoAlbums({ reach, isCyKnown: true });
    const cysToAda = { to: ada, drive: cysDrive };
    await expect.poll(() => gives(dora, cysToAda), { timeout: 5_000 }).toBe(false);
    const first = await putsAwayAtStart(dora, { how, admin: ben, album: bait });
    expect(first.node.replicas.has(cysDrive)).toBe(true);
    const again = await turnOn(first, reach);
    await expect.poll(() => gives(again, cysToAda), { timeout: 5_000 }).toBe(true);
    await Promise.all([ada, cy, again].map(turnOff));
  },
  40_000,
);

it("does not look for the lists again once the app closed", async () => {
  const { ada, dora } = await doraInAdasAlbum();
  await turnOff(dora);
  const deps = restarted(dora.deps);
  const open = deps.drives.open.bind(deps.drives);
  let reading = 0;
  let isClosed = false;
  let looksAfter = 0;
  deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await open(...args);
    const [, drive] = opened;
    if (!drive) return opened;
    const readSmall = drive.readSmall.bind(drive);
    const stats = drive.stats.bind(drive);
    drive.stats = () => {
      if (isClosed) looksAfter += 1;
      return stats();
    };
    drive.readSmall = async (...asked: Parameters<Drive["readSmall"]>) => {
      const [, , options] = asked;
      if (options?.older !== false) return readSmall(...asked);
      reading += 1;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      throw Object.assign(new Error("not here"), { code: "REQUEST_TIMEOUT" });
    };
    return opened;
  };
  const store = createPhotoStore(deps);
  await store.ready();
  await expect.poll(() => reading, { timeout: 5_000 }).toBeGreaterThan(0);
  await store.close();
  isClosed = true;
  await new Promise((resolve) => setTimeout(resolve, 7_000));
  expect(looksAfter).toBe(0);
  await turnOff(ada);
}, 30_000);

it.each([{ how: "leave" }, { how: "delete" }] as const)(
  "deletes what the others added to an album put away at start-up: $how",
  async ({ how }) => {
    const { hub, ada, dora, id, shareKey } = await doraInAdasAlbum();
    const cy = phone(hub, "Cy");
    await cy.store.ready();
    const cysDrive = await joinAsMember(ada.store, id, cy.store, shareKey);
    await expect.poll(() => dora.node.replicas.has(cysDrive), { timeout: 5_000 }).toBe(true);
    const first = await putsAwayAtStart(dora, { how, admin: ada, album: { id, shareKey } });
    expect(first.node.replicas.has(cysDrive)).toBe(false);
    await turnOff(cy);
  },
  30_000,
);

it("keeps this phone's own drive of an earlier time in the album when a leave is cut short", async () => {
  const { ada, dora, id, shareKey, doraKey } = await doraInAdasAlbum();
  await leaves(dora, { shareKey });
  await expect.poll(() => goneOn(dora), { timeout: 8_000 }).toEqual([]);
  expect((await ada.store.turnOffInvite(id))[0]).toBeNull();
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  const albums = async () => (await dora.store.folders()).folders.map((album) => album.shareKey);
  await expect.poll(albums, { timeout: 8_000 }).toEqual([shareKey]);
  const lengthOn = (who: Phone) => who.node.replicas.get(doraKey)?.length ?? 0;
  const before = lengthOn(dora);
  expect(before).toBeGreaterThan(0);

  const first = await putsAwayAtStart(dora, { how: "leave", admin: ada, album: { id, shareKey } });
  // Ada can have the old copy: a drive that starts anew under the same key would not match it.
  expect(lengthOn(first)).toBeGreaterThanOrEqual(before);
}, 40_000);
