/** Ben's new phone took his lost one's place, and says more than is its to say. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import type { FriendMessage } from "../../src/membership/records.ts";
import type { P2pEvent } from "../../src/p2p-log.ts";
import { writeAdminDrive } from "../../src/new-phone/admin-drive.ts";
import {
  albumOnMac,
  albumsOn,
  answerQuestion,
  bringBack,
  type Device,
  start,
  stop,
  WAIT,
} from "../fakes/fake-devices.ts";
import { fakeStoreDeps, joinAsMember, restarted } from "../fakes/fake-store-deps.ts";
import { albumKeyIn } from "../p2p-scenarios.ts";

type SavedAlbum = {
  id: string;
  shareKey: string;
  driveKey: string;
  invite?: { owner?: string };
  adminChain?: string[];
  holders?: Record<string, string>;
};

function savedText({ deps }: Device): string {
  return String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
}

function savedAlbum(device: Device, shareKey: string): SavedAlbum | undefined {
  const { folders }: { folders: SavedAlbum[] } = JSON.parse(savedText(device));
  return folders.find((album) => album.shareKey === shareKey);
}

function identityOf({ store }: Device): string {
  const identity = store.identity();
  if (identity === undefined) throw new Error("the device has no identity yet");
  return identity;
}

type Connections = { connections: { conn: number; identityKey: string | null }[] };

function connectionsTo(from: Device, to: Device): number[] {
  const { connections } = from.store.debugState() as Connections;
  return connections.flatMap(({ conn, identityKey }) => {
    return identityKey === identityOf(to) ? [conn] : [];
  });
}

interface SayOptions {
  to: Device;
  message: FriendMessage;
}

async function say(from: Device, options: SayOptions): Promise<void> {
  const { to, message } = options;
  await expect.poll(() => connectionsTo(from, to).length, WAIT).toBeGreaterThan(0);
  for (const conn of connectionsTo(from, to)) from.deps.network.sendAnswer(conn, message);
}

/** Long enough for a message to arrive and to be acted on. */
function settle(): Promise<void> {
  return new Promise((done) => setTimeout(done, 2_500));
}

async function roleOn(device: Device, shareKey: string): Promise<string | undefined> {
  return (await albumsOn(device)).find((album) => album.shareKey === shareKey)?.role;
}

/** Ada is the Admin of "Shared", with Ben in it, and of "Second", with Ben's new phone. Her phone is off when Ben's new one takes the lost one's place. */
async function newPhoneWithAdminOff() {
  const { hub, ada, ben, mac, shareKey } = await albumOnMac();
  const fresh = await start(fakeStoreDeps({ hub, deviceName: "Ben" }));
  await bringBack(fresh, { computer: mac });
  await expect.poll(() => roleOn(fresh, shareKey), WAIT).toBe("reader");
  const [failed, second] = await ada.store.createFolder("Second");
  if (failed) throw failed;
  await joinAsMember(ada.store, second.folder.id, fresh.store, second.folder.shareKey);
  const otherDrive = savedAlbum(fresh, second.folder.shareKey)?.driveKey ?? "";
  await stop(ada);
  await answerQuestion(ben, { isMine: true });
  return { ada, ben, fresh, shareKey, otherDrive };
}

it("a new phone of somebody blocked gets no place in the album", async () => {
  const { ada, ben, fresh, shareKey } = await newPhoneWithAdminOff();
  const bens = identityOf(ben);
  const again = restarted(ada.deps);
  again.isBlocked = (identity) => identity === bens;
  const adas = await start(again);
  await expect.poll(() => connectionsTo(fresh, adas).length, WAIT).toBeGreaterThan(0);
  await settle();
  expect(await roleOn(fresh, shareKey)).toBe("reader");

  again.isBlocked = () => false;
  await stop(adas);
  await start(restarted(again));
  await expect.poll(() => roleOn(fresh, shareKey), WAIT).toBe("member");
}, 60_000);

it("a new phone cannot name its drive of another album for its place", async () => {
  const { ada, ben, fresh, shareKey, otherDrive } = await newPhoneWithAdminOff();
  const bens = identityOf(ben);
  const again = restarted(ada.deps);
  again.isBlocked = (identity) => identity === bens;
  const failed: unknown[] = [];
  again.log = ({ event, fields }: P2pEvent) => {
    if (event === "error" && fields.where === "newPhone.place") failed.push(fields.err);
  };
  const adas = await start(again);
  await expect.poll(() => connectionsTo(fresh, adas).length, WAIT).toBeGreaterThan(0);
  await settle();
  // Its true ask waits, and this one takes its place.
  again.isBlocked = () => false;
  const album = adas.deps.drives.discoveryKeyOf(shareKey);
  await say(fresh, { to: adas, message: { kind: "newPhoneDrive", album, drive: otherDrive } });
  await settle();
  expect(Object.keys(savedAlbum(adas, shareKey)?.holders ?? {})).not.toContain(otherDrive);
  // Turned down before the drive is opened with the wrong album's key.
  expect(failed).toEqual([]);
}, 60_000);

/** The lists an Admin has on their drive, on the drive of somebody who is none. */
async function putPeopleLists(device: Device, shareKey: string): Promise<void> {
  const { driveKey = "" } = savedAlbum(device, shareKey) ?? {};
  const albumKey = albumKeyIn(savedText(device), { driveKey });
  const [error, drive] = await device.deps.drives.open(driveKey, { timeoutMs: 5_000, albumKey });
  if (error) throw error;
  await drive.put("/members.json", Buffer.from(JSON.stringify({ version: 1, members: {} })));
}

it("a member's new phone cannot say that it is the Admin now", async () => {
  const { ada, ben, mac, shareKey, hub } = await albumOnMac();
  const fresh = await start(fakeStoreDeps({ hub, deviceName: "Ben" }));
  await bringBack(fresh, { computer: mac });
  await answerQuestion(ben, { isMine: true });
  await expect.poll(() => roleOn(fresh, shareKey), WAIT).toBe("member");
  const { driveKey: drive = "" } = savedAlbum(fresh, shareKey) ?? {};
  await putPeopleLists(fresh, shareKey);
  const [error, word] = await writeAdminDrive(
    (message: string) => fresh.deps.drives.signAsIdentity(message),
    {
      v: 1,
      album: fresh.deps.drives.discoveryKeyOf(shareKey),
      old: identityOf(ben),
      from: shareKey,
      phone: identityOf(fresh),
      drive,
    },
  );
  if (error) throw error;
  await say(fresh, { to: mac, message: { kind: "adminDrive", ...word.signed } });
  await settle();
  const { invite, adminChain } = savedAlbum(mac, shareKey) ?? {};
  expect(invite?.owner).toBe(identityOf(ada));
  expect(adminChain ?? []).not.toContain(drive);
}, 60_000);
