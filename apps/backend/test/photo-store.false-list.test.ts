/** Which phone gets whose drive when the lists are false, or only part of a change to them is here. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS } from "../src/membership/join.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import {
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

it("does not go by another album's list for a drive of an album this phone left, also after a restart", async () => {
  const hub = createFakeHub();
  const [ada, ben, cy, dora] = [
    phone(hub, "Ada"),
    phone(hub, "Ben"),
    phone(hub, "Cy"),
    phone(hub, "Dora"),
  ];
  await Promise.all([ada, ben, cy, dora].map(({ store }) => store.ready()));
  const trip = await makesAlbum(ada, "Trip");
  const cysDrive = await joinAsMember(ada.store, trip.id, cy.store, trip.shareKey);
  await joinAsMember(ada.store, trip.id, dora.store, trip.shareKey);
  const bait = await makesAlbum(ben, "Bait");
  await joinAsMember(ben.store, bait.id, dora.store, bait.shareKey);
  await listsFalsely(ben, { shareKey: bait.shareKey, drive: cysDrive });
  await expect.poll(() => dora.node.replicas.has(cysDrive), { timeout: 5_000 }).toBe(true);

  // Nobody sees the leave, so it still waits after the restart.
  await turnOff(ada);
  const { folders } = await dora.store.folders();
  const onDora = folders.find(({ shareKey }) => shareKey === trip.shareKey)?.id ?? "";
  expect((await dora.store.leaveAlbum(onDora))[0]).toBeFalsy();
  await turnOff(dora);
  const again = await turnOn(dora, { devices: true });
  // The other album's lists are read again, so its own drive goes to Ben.
  const toBen = (drive: string) => gives(again, { to: ben, drive });
  await expect.poll(() => toBen(bait.shareKey), { timeout: 5_000 }).toBe(true);
  expect(toBen(cysDrive)).toBe(false);
  await Promise.all([ben, cy, again].map(turnOff));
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
