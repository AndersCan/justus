/** Real phones: a new phone is Admin again of the lost one's albums, and a late no gives them back. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { SILENCE_MS } from "../../src/new-phone/new-phones.ts";
import { PhotoError } from "../../src/photo-error.ts";
import { albumIn, askToJoin, eventually, type Peer, sharedAlbum } from "../p2p-scenarios.ts";
import { type Net, realNet } from "../real-peers.ts";

const WAIT = { timeout: 30_000, interval: 100 };
/** A device that waits for a silence looks once a minute. */
const SLOW = { timeout: 90_000, interval: 200 };
const QUIET_MS = 3_000;

const nets: Net[] = [];
afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

interface ComputerOptions {
  computer: Peer;
}

async function addComputer(phone: Peer, options: ComputerOptions): Promise<void> {
  const [shown, adding] = await Promise.all([
    options.computer.store.computers(),
    phone.store.computers(),
  ]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer, name } = code;
  expect(adding.add({ secret, computer, name })).toBeUndefined();
  await expect.poll(() => shown.read().owner?.isShutOut, WAIT).toBe(false);
}

async function bringBack(phone: Peer, options: ComputerOptions): Promise<void> {
  const [shown, bringing] = await Promise.all([
    options.computer.store.newPhoneCodes(),
    phone.store.newPhoneCodes(),
  ]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer, name } = code;
  expect(bringing.bring({ secret, computer, name })).toBeUndefined();
  await expect.poll(() => bringing.read().bringing?.state, WAIT).toBe("came");
}

/** As if the phone was named a day ago. */
function aDayPassed(device: Peer): void {
  const file = join(device.storageDir, "new-phones.json");
  const saved: { phones: { heardAt: number }[] } = JSON.parse(readFileSync(file, "utf8"));
  for (const phone of saved.phones) phone.heardAt -= SILENCE_MS;
  writeFileSync(file, JSON.stringify(saved));
}

async function photosOn(device: Peer): Promise<string[]> {
  const photos = await device.store.list({ all: true });
  return photos.map(({ name }) => name).toSorted();
}

interface Listed {
  name: string;
  isAdmin: boolean;
}

async function peopleOn(device: Peer): Promise<Listed[]> {
  const { members } = await device.store.status();
  const people: Listed[] = members.map(({ name, admin }: { name: string; admin?: boolean }) => {
    return { name, isAdmin: admin === true };
  });
  return people.toSorted((left, right) => left.name.localeCompare(right.name));
}

async function adminOn(device: Peer): Promise<string[]> {
  const people = await peopleOn(device);
  return people.flatMap(({ name, isAdmin }) => (isAdmin ? [name] : []));
}

/** Ada finds her lost phone, and says on it that the new one is not hers. */
async function sayNo(net: Net, options: { lost: Peer }): Promise<Peer> {
  const back = await net.peer("Ada", options.lost.storageDir);
  const codes = await back.store.newPhoneCodes();
  await expect.poll(() => codes.read().questions.length, WAIT).toBe(1);
  const [question] = codes.read().questions;
  expect(await codes.answer({ phone: question?.phone ?? "", isMine: false })).toBeUndefined();
  return back;
}

async function albumOn(device: Peer, options: { shareKey: string }) {
  const album = await albumIn(device.store, options.shareKey);
  if (!album) throw new Error(`no album on ${device.name}`);
  return album;
}

/** Ada's album with Ben in it, also on Ada's Mac. Her phone was lost a day ago, and her new one is Admin again. */
async function newPhoneAsAdmin() {
  const net = await realNet();
  nets.push(net);
  const {
    admin: lost,
    joiner: ben,
    shareKey,
    joinerFolderId,
  } = await sharedAlbum(net, "Ada", "Ben");
  const mac = await net.peer("Mac", undefined, { isUnmetered: true });
  await addComputer(lost, { computer: mac });
  expect((await ben.store.addBytes("b.jpg", new Uint8Array([4, 5]), joinerFolderId))[0]).toBeNull();
  for (const device of [lost, mac, ben]) {
    await expect.poll(() => photosOn(device), WAIT).toEqual(["a.jpg", "b.jpg"]);
  }
  const key = lost.albumKeyOf(shareKey);
  await lost.stop();

  const early = await net.peer("Ada's new phone");
  await bringBack(early, { computer: mac });
  await expect.poll(() => photosOn(early), WAIT).toEqual(["a.jpg", "b.jpg"]);
  const isHeard = () => readFileSync(join(ben.storageDir, "new-phones.json"), "utf8").length > 100;
  await expect.poll(isHeard, WAIT).toBe(true);
  const devices = [ben, early, mac];
  await Promise.all(devices.map((device) => device.stop()));
  for (const device of devices) aDayPassed(device);

  const [benNow, fresh, macNow] = await Promise.all([
    net.peer("Ben", ben.storageDir),
    net.peer("Ada's new phone", early.storageDir),
    net.peer("Mac", mac.storageDir, { isUnmetered: true }),
  ]);
  const roleNow = async () => (await albumIn(fresh.store, shareKey))?.role;
  await expect.poll(roleNow, SLOW).toBe("creator");
  const { id: folderId } = await albumOn(fresh, { shareKey });
  expect((await fresh.store.setActive(folderId))[0]).toBeNull();
  await expect.poll(() => adminOn(benNow), SLOW).toEqual(["Ada's new phone"]);
  return { net, lost, ben: benNow, fresh, mac: macNow, shareKey, folderId, key };
}

interface LetInOptions {
  folderId: string;
  shareKey: string;
}

async function letIn(admin: Peer, options: LetInOptions & { joiner: Peer }): Promise<string> {
  const { folderId, shareKey, joiner } = options;
  await askToJoin(admin, folderId, joiner);
  const { requests } = await eventually(
    () => admin.store.requests(),
    (asked) => asked.requests.length === 1,
    "the ask to join",
  );
  const [failed] = await admin.store.respond(folderId, requests[0].requesterKey, true, "member");
  if (failed) throw failed;
  const album = await eventually(
    () => albumIn(joiner.store, shareKey),
    (found) => found?.role === "member" && !found.pending,
    "the joiner is in the album",
  );
  return album!.id;
}

it("is Admin again after a day, lets somebody in, and gives the album back after a late no", async () => {
  const album = await newPhoneAsAdmin();
  const { net, lost, ben, fresh, mac, shareKey, folderId, key } = album;
  // The same person, once.
  expect(await peopleOn(ben)).toEqual([
    { name: "Ada's new phone", isAdmin: true },
    { name: "Ben", isAdmin: false },
  ]);
  expect(key).toBeDefined();

  const carol = await net.peer("Carol");
  const carolsFolder = await letIn(fresh, { folderId, shareKey, joiner: carol });
  const added = await carol.store.addBytes("c.jpg", new Uint8Array([6, 7, 8]), carolsFolder);
  expect(added[0]).toBeNull();
  for (const device of [ben, fresh, mac]) {
    await expect.poll(() => photosOn(device), SLOW).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
  }
  for (const device of [ben, fresh, mac, carol]) {
    expect(device.albumKeyOf(shareKey)).toEqual(key);
    expect((await albumOn(device, { shareKey })).shareKey).toBe(shareKey);
  }

  // Found, and asked, but nobody looks at it for a day: another phone is Admin.
  const found = await net.peer("Ada", lost.storageDir);
  const codes = await found.store.newPhoneCodes();
  await expect.poll(() => codes.read().questions.length, WAIT).toBe(1);
  await found.stop();
  aDayPassed(found);
  const quiet = await net.peer("Ada", lost.storageDir);
  const { id: oldFolder } = await albumOn(quiet, { shareKey });
  await expect
    .poll(async () => (await quiet.store.deleteAlbum(oldFolder))[0]?.code, WAIT)
    .toBe(PhotoError.HANDOVER_REFUSED);
  await quiet.stop();

  const back = await sayNo(net, { lost });
  await expect.poll(() => adminOn(ben), WAIT).toEqual(["Ada"]);
  await expect.poll(() => photosOn(ben), WAIT).toEqual(["a.jpg", "b.jpg"]);
  await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  for (const device of [ben, back]) {
    expect(await photosOn(device)).toEqual(["a.jpg", "b.jpg"]);
    expect(await peopleOn(device)).toEqual([
      { name: "Ada", isAdmin: true },
      { name: "Ben", isAdmin: false },
    ]);
    expect(device.albumKeyOf(shareKey)).toEqual(key);
  }
  // The old phone leads the album as before.
  const dora = await net.peer("Dora");
  const dorasFolder = await letIn(back, { folderId: oldFolder, shareKey, joiner: dora });
  expect((await dora.store.addBytes("d.jpg", new Uint8Array([1]), dorasFolder))[0]).toBeNull();
  for (const device of [ben, back]) {
    await expect.poll(() => photosOn(device), SLOW).toEqual(["a.jpg", "b.jpg", "d.jpg"]);
  }
  // The no shut out the computer that named the phone: it lost nothing, and gets nothing more.
  expect(await photosOn(mac)).toEqual(["a.jpg", "b.jpg"]);
}, 400_000);

it("deletes nothing of anybody else for 30 days", async () => {
  const { net, lost, ben, fresh, shareKey, folderId } = await newPhoneAsAdmin();
  const [refused] = await fresh.store.deleteAlbum(folderId);
  expect(refused?.code).toBe(PhotoError.NEW_PHONE_CANNOT_DELETE_YET);
  const theirs = (await fresh.store.list({ all: true })).find(({ name }) => name === "b.jpg");
  const [kept] = await fresh.store.remove(theirs?.id ?? "", folderId);
  expect(kept?.code).toBe(PhotoError.NEW_PHONE_CANNOT_DELETE_YET);

  // A changed app writes what this one refuses to.
  const { driveKey } = await fresh.store.status();
  const [closed, drive] = await fresh.drives.open(driveKey, {
    timeoutMs: 5_000,
    albumKey: fresh.albumKeyOf(shareKey),
  });
  if (closed) throw closed;
  const removed = Object.fromEntries(
    (await fresh.store.list({ all: true })).map(({ id, member }) => {
      return [`${member.key}:${id}`, { memberKey: member.key, removedAt: Date.now() }];
    }),
  );
  await drive.put("/removed.json", Buffer.from(JSON.stringify({ version: 1, removed })));
  await drive.put("/earlier.json", Buffer.from(JSON.stringify({ version: 1, earlier: [] })));
  await drive.put("/deleted.json", Buffer.from(JSON.stringify({ version: 1, at: Date.now() })));
  await expect.poll(() => photosOn(ben), WAIT).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  expect((await albumOn(ben, { shareKey })).role).toBe("member");
  expect((await ben.store.folders()).deleted).toEqual([]);

  // Also not at a start.
  await ben.stop();
  const again = await net.peer("Ben", ben.storageDir);
  await expect.poll(async () => (await albumOn(again, { shareKey })).role, WAIT).toBe("member");
  await sayNo(net, { lost });
  await expect.poll(() => photosOn(again), WAIT).toEqual(["a.jpg", "b.jpg"]);
  expect(await adminOn(again)).toEqual(["Ada"]);
}, 300_000);

it("counts whom the lost phone let in and took out just before", async () => {
  const net = await realNet();
  nets.push(net);
  const { admin: lost, joiner: ben, shareKey, folderId } = await sharedAlbum(net, "Ada", "Ben");
  const carol = await net.peer("Carol");
  await letIn(lost, { folderId, shareKey, joiner: carol });
  const mac = await net.peer("Mac", undefined, { isUnmetered: true });
  await addComputer(lost, { computer: mac });
  const namesOn = async (device: Peer) => (await peopleOn(device)).map(({ name }) => name);
  await expect.poll(async () => (await albumIn(mac.store, shareKey))?.members, WAIT).toBe(3);
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg"]);
  await mac.stop();

  const { members } = await lost.store.status();
  const { key } = members.find(({ name }: { name: string }) => name === "Carol") ?? { key: "" };
  expect((await lost.store.removeMember(folderId, key))[0]).toBeNull();
  const dan = await net.peer("Dan");
  await letIn(lost, { folderId, shareKey, joiner: dan });
  await expect.poll(() => namesOn(ben), WAIT).toEqual(["Ada", "Ben", "Dan"]);
  await Promise.all([lost, ben, carol, dan].map((device) => device.stop()));

  const macAgain = await net.peer("Mac", mac.storageDir, { isUnmetered: true });
  const early = await net.peer("Ada's new phone");
  await bringBack(early, { computer: macAgain });
  await expect.poll(() => photosOn(early), WAIT).toEqual(["a.jpg"]);
  await Promise.all([early, macAgain].map((device) => device.stop()));
  for (const device of [early, macAgain]) aDayPassed(device);
  await net.peer("Mac", mac.storageDir, { isUnmetered: true });
  const fresh = await net.peer("Ada's new phone", early.storageDir);
  await expect.poll(async () => (await albumIn(fresh.store, shareKey))?.role, SLOW).toBe("creator");
  expect((await fresh.store.setActive((await albumOn(fresh, { shareKey })).id))[0]).toBeNull();
  expect(await namesOn(fresh)).toEqual(["Ada's new phone", "Ben", "Carol"]);

  const asked = await net.peer("Ben", ben.storageDir);
  const isHeard = () => readFileSync(join(ben.storageDir, "new-phones.json"), "utf8").length > 100;
  await expect.poll(isHeard, WAIT).toBe(true);
  await asked.stop();
  aDayPassed(asked);
  const benNow = await net.peer("Ben", ben.storageDir);
  const now = ["Ada's new phone", "Ben", "Dan"];
  await expect.poll(() => namesOn(fresh), SLOW).toEqual(now);
  await expect.poll(() => namesOn(benNow), SLOW).toEqual(now);
}, 400_000);
