/** Real phones: a person's computer gets their albums from their phone, and the photos from everybody in them. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { isSaved } from "../../src/start-over/start-over.ts";
import { type Peer, sharedAlbum } from "../p2p-scenarios.ts";
import { type Net, realNet } from "../real-peers.ts";

const WAIT = { timeout: 30_000, interval: 100 };

const nets: Net[] = [];
afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

interface AddComputerOptions {
  computer: Peer;
}

async function addComputer(phone: Peer, options: AddComputerOptions): Promise<void> {
  const [shown, adding] = await Promise.all([
    options.computer.store.computers(),
    phone.store.computers(),
  ]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer, name } = code;
  expect(adding.add({ secret, computer, name })).toBeUndefined();
  await expect.poll(() => adding.read().adding?.state, WAIT).toBe("added");
  await expect.poll(() => shown.read().owner?.isShutOut, WAIT).toBe(false);
}

/** Every photo the device holds in full, by name. */
async function photosOn(device: Peer): Promise<string[]> {
  const photos = await device.store.list({ all: true });
  const here = photos.filter(({ holders }) => holders?.here);
  const names = here.map(({ name }) => name);
  return names.toSorted();
}

async function albumsOn(device: Peer): Promise<string[]> {
  const { folders } = await device.store.folders();
  const names = folders.map(({ name }) => name);
  return names.toSorted();
}

interface SavedAlbum {
  name: string;
  notice?: { kind: string };
  endsAt?: number;
}

interface NamedOptions {
  name: string;
}

function savedAlbum(device: Peer, options: NamedOptions): SavedAlbum | undefined {
  const saved: { folders: SavedAlbum[] } = JSON.parse(
    readFileSync(join(device.storageDir, "justus.json"), "utf8"),
  );
  return saved.folders.find(({ name }) => name === options.name);
}

async function savesOf(phone: Peer) {
  const computers = await phone.store.computers();
  return computers.read().computers[0]?.saves;
}

interface AddPhotoOptions extends NamedOptions {
  /** Default: the active album. */
  folderId?: string;
  /** What is in it, over and over. */
  content?: number;
}

async function addPhoto(phone: Peer, options: AddPhotoOptions): Promise<void> {
  if (options.folderId) expect((await phone.store.setActive(options.folderId))[0]).toBeNull();
  const [error] = await phone.store.addBytes(
    options.name,
    new Uint8Array(200_000).fill(options.content ?? 7),
  );
  expect(error).toBeNull();
}

it("a computer saves its person's albums, also somebody else's, later ones and with the phone off", async () => {
  const net = await realNet();
  nets.push(net);
  const { admin: ada, joiner: ben } = await sharedAlbum(net, "Ada", "Ben");
  const mac = await net.peer("Mac", undefined, { isUnmetered: true });
  await addComputer(ben, { computer: mac });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg"]);
  await expect.poll(() => savesOf(ben), WAIT).toEqual({ photosLeft: 0, albumsLeft: 0 });

  const own = await ben.store.computers();
  const identity = own.read().computers[0]?.identity ?? "";
  expect(await own.rename({ identity, name: "Study" })).toBeUndefined();
  await expect.poll(async () => (await mac.store.status()).members[0]?.name, WAIT).toBe("Study");

  const [failed, created] = await ben.store.createFolder("Garden");
  if (failed) throw failed;
  await addPhoto(ben, { name: "own.jpg", folderId: created.folder.id });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg", "own.jpg"]);
  const garden = expect.objectContaining({ name: "Garden", photos: 1, left: 0, isFull: false });
  const shared = expect.objectContaining({ name: "Shared", photos: 1, left: 0, isFull: false });
  const albums = expect.arrayContaining([garden, shared]);
  await expect
    .poll(() => mac.store.savedAlbums(), WAIT)
    .toEqual({ albums, isPersonConnected: true });

  expect((await ben.store.setName("Benny"))[0]).toBeNull();
  const codes = await mac.store.computers();
  await expect.poll(() => codes.read().owner?.name, WAIT).toBe("Benny");

  await ben.stop();
  await expect
    .poll(async () => (await mac.store.savedAlbums()).isPersonConnected, WAIT)
    .toBe(false);
  await addPhoto(ada, { name: "later.jpg" });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg", "later.jpg", "own.jpg"]);
  expect(await albumsOn(mac)).toEqual(["Garden", "Shared"]);

  // Starting over deletes what it knows, so it has to know everything Justus writes.
  expect(readdirSync(mac.storageDir).filter((name) => !isSaved(name))).toEqual([]);
}, 120_000);

const LATER = 29 * 24 * 60 * 60_000;

/** Ada's album with Ben in it and a photo of each, all of it saved on Ben's Mac. */
async function savedOnMac() {
  const net = await realNet();
  nets.push(net);
  const shared = await sharedAlbum(net, "Ada", "Ben");
  const { admin: ada, joiner: ben, folderId, joinerFolderId } = shared;
  const mac = await net.peer("Mac", undefined, { isUnmetered: true });
  await addPhoto(ben, { name: "ben.jpg", folderId: joinerFolderId });
  await addComputer(ben, { computer: mac });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg", "ben.jpg"]);
  return { net, ada, ben, mac, folderId, joinerFolderId };
}

it("keeps an album its Admin deleted for 30 days, with everybody's photos", async () => {
  const { net, ada, mac, folderId } = await savedOnMac();
  expect((await ada.store.deleteAlbum(folderId))[0]).toBeNull();
  await expect
    .poll(() => savedAlbum(mac, { name: "Shared" })?.endsAt, WAIT)
    .toBeGreaterThan(Date.now() + LATER);
  expect(await photosOn(mac)).toEqual(["a.jpg", "ben.jpg"]);
  const saved = await mac.store.savedAlbums();
  expect(saved.albums).toEqual([
    expect.objectContaining({ name: "Shared", photos: 2, left: undefined }),
  ]);

  await mac.stop();
  const restarted = await net.peer("Mac", mac.storageDir, { isUnmetered: true });
  await expect.poll(() => photosOn(restarted), WAIT).toEqual(["a.jpg", "ben.jpg"]);
}, 120_000);

it("keeps an album its person left for 30 days, also their own photos", async () => {
  const { ben, mac, joinerFolderId } = await savedOnMac();
  expect((await ben.store.leaveAlbum(joinerFolderId))[0]).toBeNull();
  await expect
    .poll(() => savedAlbum(mac, { name: "Shared" })?.endsAt, WAIT)
    .toBeGreaterThan(Date.now() + LATER);
  // When it goes is all there is to say: nobody removed anybody.
  const { folders } = await mac.store.folders();
  expect(folders[0]?.keptForPerson?.endsAt).toBeGreaterThan(Date.now() + LATER);
  expect(folders[0]?.notice).toBeUndefined();
  // Ada's phone took Ben out by now, and Ben's photos went from it.
  expect(await photosOn(mac)).toEqual(["a.jpg", "ben.jpg"]);
}, 120_000);

it("keeps what it has when its person is removed, and gets nothing more", async () => {
  const { ada, mac, folderId } = await savedOnMac();
  const status = await ada.store.status();
  const ben = status.members.find((member: { name: string }) => member.name === "Ben");
  expect((await ada.store.removeMember(folderId, ben?.key ?? ""))[0]).toBeNull();
  await expect.poll(() => savedAlbum(mac, { name: "Shared" })?.notice?.kind, WAIT).toBe("removed");
  await addPhoto(ada, { name: "later.jpg", folderId });
  // Long enough for a photo to come: the ones before took less.
  await new Promise((done) => setTimeout(done, 4_000));
  expect(await photosOn(mac)).toEqual(["a.jpg", "ben.jpg"]);
  expect(savedAlbum(mac, { name: "Shared" })?.endsAt).toBeUndefined();
}, 120_000);

it("tells its person's phone that everything is left to save, once it is to start over", async () => {
  const { ben, mac } = await savedOnMac();
  await expect.poll(() => savesOf(ben), WAIT).toEqual({ photosLeft: 0, albumsLeft: 0 });
  const own = await mac.store.computers();
  expect(own.startOver({ isWanted: true })).toBeUndefined();
  await expect.poll(() => savesOf(ben), WAIT).toEqual({ photosLeft: 2, albumsLeft: 0 });
  expect(own.startOver({ isWanted: false })).toBeUndefined();
  await expect.poll(() => savesOf(ben), WAIT).toEqual({ photosLeft: 0, albumsLeft: 0 });
}, 120_000);

interface AlbumOptions {
  id: string;
}

/** What the phone knows of the album on its only computer. */
async function albumOnComputer(phone: Peer, options: AlbumOptions) {
  const own = await phone.store.computers();
  const { computers } = own.read();
  const isOnline = computers[0]?.isOnline;
  const count = computers[0]?.albums?.find(({ id }: AlbumOptions) => id === options.id);
  return {
    isOnline,
    photosLeft: count?.photosLeft,
    isNow: count?.isNow,
    readTo: count?.readTo,
  };
}

interface InAlbumOptions extends AlbumOptions, NamedOptions {}

/** Whether the computer's count is with that photo, by the version of the phone's drive that the photo came with. */
async function isCounted(phone: Peer, options: InAlbumOptions): Promise<boolean> {
  const { id, name } = options;
  const photos = await phone.store.list({ all: true });
  const driveVersion = photos.find((each) => each.name === name)?.driveVersion;
  if (driveVersion === undefined) throw new Error(`no version of ${name}`);
  const { readTo } = await albumOnComputer(phone, { id });
  return readTo !== undefined && driveVersion <= readTo;
}

it("says with each count which of the phone's photos it is made from, also after the phone restarts", async () => {
  const { net, ben, mac, joinerFolderId: id } = await savedOnMac();
  const allThere = { isOnline: true, photosLeft: 0, isNow: true };
  await expect.poll(() => isCounted(ben, { id, name: "ben.jpg" }), WAIT).toBe(true);
  await addPhoto(ben, { name: "later.jpg", folderId: id, content: 11 });
  await expect.poll(() => isCounted(ben, { id, name: "later.jpg" }), WAIT).toBe(true);
  await expect.poll(() => albumOnComputer(ben, { id }), WAIT).toMatchObject(allThere);
  expect(await photosOn(mac)).toEqual(["a.jpg", "ben.jpg", "later.jpg"]);

  await mac.stop();
  await expect.poll(async () => (await albumOnComputer(ben, { id })).isOnline, WAIT).toBe(false);
  const added = ["off 1.jpg", "off 2.jpg", "off 3.jpg"];
  for (const [index, name] of added.entries()) {
    await addPhoto(ben, { name, folderId: id, content: 13 + index });
  }
  await ben.stop();
  const phone = await net.peer("Ben", ben.storageDir);
  const counted = await Promise.all(
    ["later.jpg", ...added].map((name) => isCounted(phone, { id, name })),
  );
  expect(counted).toEqual([true, false, false, false]);

  const restarted = await net.peer("Mac", mac.storageDir, { isUnmetered: true });
  await expect.poll(() => isCounted(phone, { id, name: "off 3.jpg" }), WAIT).toBe(true);
  await expect.poll(() => albumOnComputer(phone, { id }), WAIT).toMatchObject(allThere);
  expect(await photosOn(restarted)).toEqual(["a.jpg", "ben.jpg", "later.jpg", ...added]);
}, 180_000);

async function deletedOn(computer: Peer): Promise<string[]> {
  const { photos } = await computer.store.deletedPhotos();
  return photos.map(({ album }) => album);
}

interface DeleteOptions extends NamedOptions {
  folderId: string;
}

async function deletePhoto(phone: Peer, options: DeleteOptions): Promise<void> {
  const { name, folderId } = options;
  const photos = await phone.store.list({ all: true });
  const photo = photos.find((each) => each.name === name);
  if (!photo) throw new Error(`no ${name}`);
  const [error] = await phone.store.remove(photo.id, folderId);
  expect(error).toBeNull();
}

it("keeps what its person deleted for 30 days, and nobody else's photos", async () => {
  const { net, ada, ben, mac, folderId, joinerFolderId } = await savedOnMac();
  // Ada's goes from everywhere at once.
  await deletePhoto(ada, { name: "a.jpg", folderId });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["ben.jpg"]);
  await deletePhoto(ben, { name: "ben.jpg", folderId: joinerFolderId });
  await expect.poll(() => photosOn(mac), WAIT).toEqual([]);
  await expect.poll(() => deletedOn(mac), WAIT).toEqual(["Shared"]);
  const { photos } = await mac.store.deletedPhotos();
  expect(photos[0]?.endsAt).toBeGreaterThan(Date.now() + LATER);

  await mac.stop();
  const restarted = await net.peer("Mac", mac.storageDir, { isUnmetered: true });
  const ids = photos.map(({ id }) => id);
  expect(await restarted.store.saveDeleted(ids)).toEqual([null, { saved: 1, failed: 0 }]);
  const downloads = join(mac.storageDir, "downloads");
  const [saved] = readdirSync(downloads);
  expect(photos[0]?.name).toBe(saved);
  expect(readFileSync(join(downloads, saved ?? ""))).toHaveLength(200_000);
}, 120_000);

it("keeps a photo of its person that the Admin took out", async () => {
  const { ada, mac, folderId } = await savedOnMac();
  await deletePhoto(ada, { name: "ben.jpg", folderId });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg"]);
  await expect.poll(() => deletedOn(mac), WAIT).toEqual(["Shared"]);
}, 120_000);

it("keeps every photo that its person deletes in a row, also while it is off", async () => {
  const { net, ben, mac, joinerFolderId } = await savedOnMac();
  const names = ["one.jpg", "two.jpg", "three.jpg", "four.jpg", "five.jpg"];
  for (const [index, name] of names.entries()) {
    // The album takes the same bytes for the same photo.
    await addPhoto(ben, { name, folderId: joinerFolderId, content: 10 + index });
  }
  await expect.poll(async () => (await photosOn(mac)).length, WAIT).toBe(7);
  for (const name of names.slice(0, 3)) {
    await deletePhoto(ben, { name, folderId: joinerFolderId });
  }
  await expect.poll(async () => (await deletedOn(mac)).length, WAIT).toBe(3);
  await mac.stop();
  for (const name of names.slice(3)) await deletePhoto(ben, { name, folderId: joinerFolderId });
  const restarted = await net.peer("Mac", mac.storageDir, { isUnmetered: true });
  await expect.poll(async () => (await deletedOn(restarted)).length, WAIT).toBe(5);
  await expect.poll(() => photosOn(restarted), WAIT).toEqual(["a.jpg", "ben.jpg"]);
}, 120_000);

interface IsOffOnOptions {
  id: string;
}

/** What the phone says of the album on its computer: isOff, when it is off there. */
async function offOn(phone: Peer, options: IsOffOnOptions) {
  const { computers } = (await phone.store.computers()).read();
  const count = computers[0]?.albums?.find(({ id }: IsOffOnOptions) => id === options.id);
  return { isOff: count?.isOff };
}

it("an album switched off on a computer is not saved there, and the phone says so", async () => {
  const { net, ben, mac, joinerFolderId } = await savedOnMac();
  const [failed, created] = await ben.store.createFolder("Garden");
  if (failed) throw failed;
  const gardenId = created.folder.id;
  await addPhoto(ben, { name: "own.jpg", folderId: gardenId });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg", "ben.jpg", "own.jpg"]);

  const { folders } = await mac.store.folders();
  const garden = folders.find(({ name }) => name === "Garden");
  const off = { folderId: garden?.id ?? "", isOn: false, mobileData: false };
  expect((await mac.store.setKeepAll(off))[0]).toBeNull();
  await expect.poll(async () => (await savesOf(ben))?.albumsOff, WAIT).toBe(1);
  await expect.poll(() => offOn(ben, { id: gardenId }), WAIT).toEqual({ isOff: true });

  await addPhoto(ben, { name: "off.jpg", folderId: gardenId, content: 21 });
  await addPhoto(ben, { name: "on.jpg", folderId: joinerFolderId, content: 22 });
  const kept = ["a.jpg", "ben.jpg", "on.jpg", "own.jpg"];
  await expect.poll(() => photosOn(mac), WAIT).toEqual(kept);
  await new Promise((done) => setTimeout(done, 4_000));
  expect(await photosOn(mac)).toEqual(kept);

  await mac.stop();
  const restarted = await net.peer("Mac", mac.storageDir, { isUnmetered: true });
  await expect.poll(async () => (await savesOf(ben))?.albumsOff, WAIT).toBe(1);
  await expect.poll(() => offOn(ben, { id: gardenId }), WAIT).toEqual({ isOff: true });
  await expect.poll(() => photosOn(restarted), WAIT).toEqual(kept);

  const again = (await restarted.store.folders()).folders.find(({ name }) => name === "Garden");
  const switchOn = { folderId: again?.id ?? "", isOn: true, mobileData: true };
  expect((await restarted.store.setKeepAll(switchOn))[0]).toBeNull();
  const all = ["a.jpg", "ben.jpg", "off.jpg", "on.jpg", "own.jpg"];
  await expect.poll(() => photosOn(restarted), WAIT).toEqual(all);
  await expect.poll(() => offOn(ben, { id: gardenId }), WAIT).toEqual({ isOff: undefined });
  await expect.poll(() => savesOf(ben), WAIT).toEqual({ photosLeft: 0, albumsLeft: 0 });
}, 180_000);
