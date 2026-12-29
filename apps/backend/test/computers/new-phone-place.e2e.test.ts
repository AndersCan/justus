/** Real phones: a new phone that took the lost one's place adds photos to somebody else's album. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { SILENCE_MS } from "../../src/new-phone/new-phones.ts";
import { askToJoin, type Peer, sharedAlbum } from "../p2p-scenarios.ts";
import { albumKeyOn, type Net, openWithHeldKey, realNet } from "../real-peers.ts";

const WAIT = { timeout: 30_000, interval: 100 };
/** A device that waits for a silence looks once a minute. */
const SLOW = { timeout: 120_000, interval: 200 };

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

async function photosOn(device: Peer): Promise<string[]> {
  const photos = await device.store.list({ all: true });
  return photos.map(({ name }) => name).toSorted();
}

interface AddPhotoOptions {
  name: string;
  content: number;
}

async function addPhoto(phone: Peer, options: AddPhotoOptions): Promise<void> {
  const bytes = new Uint8Array(200_000).fill(options.content);
  expect((await phone.store.addBytes(options.name, bytes))[0]).toBeNull();
}

/** Whoever the device lists in its album, by who they are. */
async function peopleOn(device: Peer): Promise<(string | undefined)[]> {
  const { members } = await device.store.status();
  return members.map(({ identity }: { identity?: string }) => identity).toSorted();
}

interface SavedAlbum {
  id: string;
  driveKey: string;
  shareKey: string;
  role: string;
  ofPerson?: string;
  asPerson?: string;
  notes?: Record<string, { state: string }>;
  notice?: { kind: string };
}

function savedAlbums(device: Peer): SavedAlbum[] {
  const file = join(device.storageDir, "justus.json");
  const saved: { folders: SavedAlbum[] } = JSON.parse(readFileSync(file, "utf8"));
  return saved.folders;
}

interface NamedPhone {
  heardAt?: unknown;
  followedAt?: unknown;
}

/** The named phones as the device has them on disk. */
function namedPhones(device: Peer): NamedPhone[] {
  const file = join(device.storageDir, "new-phones.json");
  if (!existsSync(file)) return [];
  const saved: { phones: NamedPhone[] } = JSON.parse(readFileSync(file, "utf8"));
  return saved.phones;
}

/** Waits until each named phone has a heardAt; without one its silence never starts. */
async function heardAtIsSaved(device: Peer): Promise<void> {
  await expect.poll(() => allHeard(device), WAIT).toBe(true);
}

function allHeard(device: Peer): boolean {
  return namedPhones(device).every((phone) => typeof phone.heardAt === "number");
}

interface DayOptions {
  /** Whose device it is, for the error. */
  who: string;
}

/** As if the phone was named a day ago. */
function aDayPassed(device: Peer, options: DayOptions): void {
  const file = join(device.storageDir, "new-phones.json");
  const saved: { phones: NamedPhone[] } = JSON.parse(readFileSync(file, "utf8"));
  for (const phone of saved.phones) {
    if (typeof phone.heardAt !== "number") {
      throw new Error(`${options.who}: a named phone has no heardAt, so its silence never started`);
    }
    phone.heardAt -= SILENCE_MS;
  }
  writeFileSync(file, JSON.stringify(saved));
}

/** What a device has on disk about its named phones and its albums, for a failed poll. */
function described(device: Peer): string {
  const phones = namedPhones(device).map(({ heardAt, followedAt }) => ({ heardAt, followedAt }));
  const file = join(device.storageDir, "justus.json");
  const albums = existsSync(file)
    ? savedAlbums(device).map(({ role, ofPerson, asPerson }) => ({ role, ofPerson, asPerson }))
    : [];
  return `${device.name}: phones ${JSON.stringify(phones)}, albums ${JSON.stringify(albums)}`;
}

interface LostPhoneOptions {
  /** What Ada lets Ben do. */
  role?: "member" | "reader";
}

/** Ben's phone is lost, and his new one took its place in Ada's album a day later. */
async function newPhoneInPlace(options: LostPhoneOptions = {}) {
  const net = await realNet();
  nets.push(net);
  const { admin: ada, joiner: ben, folderId } = await sharedAlbum(net, "Ada", "Ben");
  await addPhoto(ben, { name: "old.jpg", content: 7 });
  await expect.poll(() => photosOn(ada), WAIT).toEqual(["a.jpg", "old.jpg"]);
  const [, person] = [ada, ben].map(({ store }) => store.identity());
  if (options.role === "reader") {
    await expect.poll(() => keyOf(ada, { person }), WAIT).not.toBe("");
    expect((await ada.store.makeViewer(folderId, await keyOf(ada, { person })))[0]).toBeNull();
    await expect.poll(() => savedAlbums(ben)[0]?.role, WAIT).toBe("reader");
  }
  const mac = await net.peer("Mac", undefined, { isUnmetered: true });
  await addComputer(ben, { computer: mac });
  await expect.poll(async () => (await mac.store.savedAlbums()).albums[0]?.left, WAIT).toBe(0);
  await ben.stop();
  const fresh = await net.peer("Ben's new phone");
  await bringBack(fresh, { computer: mac });
  await expect.poll(() => photosOn(fresh), WAIT).toEqual(["a.jpg", "old.jpg"]);
  const phonesFile = join(ada.storageDir, "new-phones.json");
  await expect.poll(() => readFileSync(phonesFile, "utf8").length > 100, WAIT).toBe(true);
  expect(savedAlbums(fresh)[0]?.ofPerson).toBe(person);

  await Promise.all([ada, fresh, mac].map(heardAtIsSaved));
  await Promise.all([ada, fresh, mac].map((device) => device.stop()));
  aDayPassed(ada, { who: "Ada" });
  aDayPassed(fresh, { who: "Ben's new phone" });
  aDayPassed(mac, { who: "Mac" });
  const [adaNow, freshNow, macNow] = await Promise.all([
    net.peer("Ada", ada.storageDir),
    net.peer("Ben's new phone", fresh.storageDir),
    net.peer("Mac", mac.storageDir, { isUnmetered: true }),
  ]);
  await expect
    .poll(() => savedAlbums(freshNow)[0]?.asPerson, SLOW)
    .toBe(person)
    .catch((error: unknown) => {
      throw new Error(`asPerson never set. ${described(adaNow)}; ${described(freshNow)}`, {
        cause: error,
      });
    });
  return { net, ada: adaNow, ben, fresh: freshNow, mac: macNow, folderId, person };
}

it("adds photos for its person, who is shown once, until the old phone says no", async () => {
  const { net, ada, ben, fresh, mac, person } = await newPhoneInPlace();
  const both = [ada.store.identity(), person].toSorted();
  await expect.poll(async () => (await fresh.store.status()).folder.role, WAIT).toBe("member");
  await addPhoto(fresh, { name: "new.jpg", content: 9 });
  await expect.poll(() => photosOn(ada), WAIT).toEqual(["a.jpg", "new.jpg", "old.jpg"]);
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg", "new.jpg", "old.jpg"]);
  expect(await peopleOn(ada)).toEqual(both);
  const [album] = (await ada.store.folders()).folders;
  expect(album?.members).toBe(2);
  // Its own row has its own identity.
  expect(await peopleOn(fresh)).toHaveLength(2);
  // The album goes on naming the person.
  expect(Object.keys(savedAlbums(ada)[0]?.notes ?? {})).toEqual([person]);
  // Until the old phone had its time to say no, its photos stay.
  const own = savedAlbums(fresh)[0];
  expect(own?.ofPerson).toBeUndefined();
  const [freshAlbum] = (await fresh.store.folders()).folders;
  const [refusal] = await fresh.store.leaveAlbum(freshAlbum?.id ?? "");
  expect(refusal?.code).toBe("justus.photos/new-phone-cannot-delete-yet");

  const back = await net.peer("Ben", ben.storageDir);
  const old = await back.store.newPhoneCodes();
  await expect.poll(() => old.read().questions.length, WAIT).toBe(1);
  const [question] = old.read().questions;
  expect(await old.answer({ phone: question?.phone ?? "", isMine: false })).toBeUndefined();
  await expect.poll(() => photosOn(ada), WAIT).toEqual(["a.jpg", "old.jpg"]);
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg", "old.jpg"]);
  expect(await peopleOn(ada)).toEqual(both);
  await expect.poll(() => savedAlbums(fresh)[0]?.ofPerson, WAIT).toBe(person);
  expect(savedAlbums(fresh)[0]?.role).toBe("reader");
  await addPhoto(back, { name: "again.jpg", content: 11 });
  await expect.poll(() => photosOn(ada), WAIT).toEqual(["a.jpg", "again.jpg", "old.jpg"]);
}, 300_000);

interface PersonOptions {
  person: string | undefined;
}

/** The key Ada's app shows for the person. */
async function keyOf(admin: Peer, options: PersonOptions): Promise<string> {
  const { members } = await admin.store.status();
  const listed = members.find((each: { identity?: string }) => each.identity === options.person);
  return listed?.key ?? "";
}

it("stays a Viewer until the Admin says more, gives a new computer the album, and goes with its person", async () => {
  const { net, ada, fresh, folderId, person } = await newPhoneInPlace({ role: "reader" });
  expect(savedAlbums(fresh)[0]?.role).toBe("reader");
  const bytes = new Uint8Array(200_000).fill(9);
  expect((await fresh.store.addBytes("new.jpg", bytes))[0]).not.toBeNull();
  expect((await ada.store.status()).members).toHaveLength(2);

  expect((await ada.store.makeMember(folderId, await keyOf(ada, { person })))[0]).toBeNull();
  await expect.poll(async () => (await fresh.store.status()).folder.role, WAIT).toBe("member");
  await addPhoto(fresh, { name: "new.jpg", content: 9 });
  await expect.poll(() => photosOn(ada), WAIT).toEqual(["a.jpg", "new.jpg", "old.jpg"]);

  const tower = await net.peer("Tower", undefined, { isUnmetered: true });
  await addComputer(fresh, { computer: tower });
  await expect.poll(() => photosOn(tower), WAIT).toEqual(["a.jpg", "new.jpg", "old.jpg"]);
  // The lost phone's photo too, which only the first computer has.
  await expect.poll(async () => (await tower.store.savedAlbums()).albums[0]?.left, WAIT).toBe(0);

  expect((await ada.store.removeMember(folderId, await keyOf(ada, { person })))[0]).toBeNull();
  expect(await peopleOn(ada)).toEqual([ada.store.identity()]);
  await expect.poll(() => savedAlbums(fresh)[0]?.notice?.kind, WAIT).toBe("removed");
}, 300_000);

interface MovingAlbum extends SavedAlbum {
  id: string;
  adminChain?: string[];
  selfNs?: string;
}

/** As an earlier version left an album that was handed on: it goes on with a new key at the next start. */
function getsNewKey(admin: Peer): void {
  const file = join(admin.storageDir, "justus.json");
  const saved: { folders: MovingAlbum[] } = JSON.parse(readFileSync(file, "utf8"));
  for (const album of saved.folders) {
    const { id, shareKey } = album;
    Object.assign(album, { adminChain: [shareKey, shareKey], selfNs: `folder/${id}` });
  }
  writeFileSync(file, JSON.stringify(saved));
}

function shareKeysOn(device: Peer): string[] {
  return savedAlbums(device).map(({ shareKey }) => shareKey);
}

it("stays with an album's new key after a restart, though the computer gave it the old one", async () => {
  const { net, ada, fresh, mac } = await newPhoneInPlace();
  const [before] = shareKeysOn(ada);
  await mac.stop();
  await ada.stop();
  getsNewKey(ada);
  const adaNow = await net.peer("Ada", ada.storageDir);
  await expect.poll(() => shareKeysOn(adaNow)[0], WAIT).not.toBe(before);
  const after = shareKeysOn(adaNow);
  await expect.poll(() => shareKeysOn(fresh), SLOW).toEqual(after);

  await fresh.stop();
  const given = readFileSync(join(fresh.storageDir, "computer-albums.json"), "utf8");
  expect(given).toContain(before);
  const freshNow = await net.peer("Ben's new phone", fresh.storageDir);
  // Longer than it takes to open what a computer gave.
  await new Promise((done) => setTimeout(done, 8_000));
  expect(shareKeysOn(freshNow)).toEqual(after);
  await expect.poll(async () => (await freshNow.store.status()).folder.role, WAIT).toBe("member");
}, 400_000);

interface DriveOptions {
  key: string;
}

/** Counts the bytes of the drive's photos that the device has, of the photos that are in it now, also later on. */
async function photoBytesOn(device: Peer, options: DriveOptions) {
  const { key } = options;
  const [unopened, drive] = await openWithHeldKey(device, { key, timeoutMs: 10_000 });
  if (unopened) throw unopened;
  const paths: string[] = [];
  for await (const { path } of drive.list("/photos")) paths.push(path);
  for (const path of paths) await drive.download(path, { timeoutMs: 20_000 });
  const version = drive.version();
  return async (now: Peer): Promise<number> => {
    const albumKey = albumKeyOn(now, savedAlbums(now)[0]?.shareKey ?? "");
    const [error, then] = await now.drives.openAt(key, version, { timeoutMs: 10_000, albumKey });
    if (error) throw error;
    const sizes = await Promise.all(paths.map((path) => then.bytesHere(path)));
    await now.drives.release(then);
    return sizes.reduce((sum, size) => sum + size, 0);
  };
}

it("somebody who leaves an album whose Admin lost their phone takes their photos from everybody", async () => {
  const net = await realNet();
  nets.push(net);
  const { admin: ada, joiner: ben, folderId } = await sharedAlbum(net, "Ada", "Ben");
  const carol = await net.peer("Carol");
  await askToJoin(ada, folderId, carol);
  await expect.poll(async () => (await ada.store.requests()).requests.length, WAIT).toBe(1);
  const { requesterKey } = (await ada.store.requests()).requests[0];
  expect((await ada.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
  await addPhoto(ben, { name: "ben.jpg", content: 7 });
  const both = ["a.jpg", "ben.jpg"];
  for (const device of [ada, carol]) await expect.poll(() => photosOn(device), WAIT).toEqual(both);
  const mac = await net.peer("Mac", undefined, { isUnmetered: true });
  await addComputer(ada, { computer: mac });
  await expect.poll(async () => (await mac.store.savedAlbums()).albums[0]?.left, WAIT).toBe(0);
  await ada.stop();
  const fresh = await net.peer("Ada's new phone");
  await bringBack(fresh, { computer: mac });
  await expect.poll(() => photosOn(fresh), WAIT).toEqual(both);
  for (const { storageDir } of [ben, carol]) {
    const file = join(storageDir, "new-phones.json");
    const hasHeard = () => existsSync(file) && readFileSync(file, "utf8").length > 100;
    await expect.poll(hasHeard, WAIT).toBe(true);
  }

  const devices = [ben, carol, fresh, mac];
  await Promise.all(devices.map((device) => device.stop()));
  const names = ["Ben", "Carol", "Ada's new phone", "Mac"];
  for (const [at, device] of devices.entries()) aDayPassed(device, { who: names[at] });
  const [benNow, carolNow, freshNow, macNow] = await Promise.all([
    net.peer("Ben", ben.storageDir),
    net.peer("Carol", carol.storageDir),
    net.peer("Ada's new phone", fresh.storageDir),
    net.peer("Mac", mac.storageDir, { isUnmetered: true }),
  ]);
  const ledBy = async ({ store }: Peer) => (await store.folders()).folders[0]?.ledByLostPhone;
  await expect.poll(() => ledBy(freshNow), SLOW).toBe("yours");
  for (const device of [benNow, carolNow]) {
    await expect.poll(() => ledBy(device), SLOW).toBe("theirs");
  }
  const { id = "", driveKey: key = "" } = savedAlbums(benNow)[0] ?? {};
  const holding = [carolNow, freshNow, macNow];
  const [onCarol, onFresh, onMac] = await Promise.all(
    holding.map((device) => photoBytesOn(device, { key })),
  );
  const size = 200_000;
  expect([await onCarol(carolNow), await onFresh(freshNow), await onMac(macNow)]).toEqual([
    size,
    size,
    size,
  ]);

  // Carol is off, and meets nobody but Ben later on, who was started again.
  await carolNow.stop();
  expect((await benNow.store.leaveAlbum(id))[0]).toBeNull();
  for (const device of [freshNow, macNow]) {
    await expect.poll(() => photosOn(device), WAIT).toEqual(["a.jpg"]);
  }
  await expect.poll(() => onFresh(freshNow), WAIT).toBe(0);
  await expect.poll(() => onMac(macNow), WAIT).toBe(0);
  // Only the Admin takes somebody off the lists.
  expect(await peopleOn(freshNow)).toContain(ben.store.identity());
  await Promise.all([benNow, freshNow, macNow].map((device) => device.stop()));
  await net.peer("Ben", ben.storageDir);
  const carolBack = await net.peer("Carol", carol.storageDir);
  await expect.poll(() => photosOn(carolBack), SLOW).toEqual(["a.jpg"]);
  await expect.poll(() => onCarol(carolBack), WAIT).toBe(0);
}, 300_000);
