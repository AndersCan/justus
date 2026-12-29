/** Ada is the Admin and loses her phone; her computer names a new one, which a day of silence lets in. */
import { join } from "node:path";
import { expect } from "vite-plus/test";
import { createPhotoStore, type PhotoStore } from "../../src/photo-store.ts";
import type { Drive } from "../../src/ports/drive-store.ts";
import { albumKeyIn } from "../p2p-scenarios.ts";
import { smallPhoto } from "../small-photo.ts";
import { type FakeStoreDeps, fakeStoreDeps, joinAsMember, restarted } from "./fake-store-deps.ts";
import { createFakeHub, type FakeHub, setFakeNodeConnected } from "./fake-world.ts";

export const WAIT = { timeout: 20_000, interval: 50 };
const DAY_MS = 24 * 60 * 60_000;

export type Device = { deps: FakeStoreDeps; store: PhotoStore };

const open: Device[] = [];

export async function closeDevices(): Promise<void> {
  await Promise.all(open.splice(0).map(({ store }) => store.close()));
}

export async function start(deps: FakeStoreDeps): Promise<Device> {
  const device = { deps, store: createPhotoStore(deps) };
  open.push(device);
  await device.store.ready();
  return device;
}

export async function stop(device: Device): Promise<void> {
  open.splice(open.indexOf(device), 1);
  await device.store.close();
}

interface StartOptions {
  /** Changes what the device can do from this start on. */
  limit?(deps: FakeStoreDeps): void;
}

export async function startAgain(device: Device, options: StartOptions = {}): Promise<Device> {
  if (open.includes(device)) await stop(device);
  const deps = restarted(device.deps);
  options.limit?.(deps);
  return start(deps);
}

export function identityOf({ store }: Device): string {
  const identity = store.identity();
  if (identity === undefined) throw new Error("the device has no identity yet");
  return identity;
}

export type SavedAlbum = {
  id: string;
  role: string;
  shareKey: string;
  driveKey: string;
  invite?: { owner?: string };
  adminChain?: string[];
};

export function savedText({ deps }: Device): string {
  return String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
}

/** The one album on the device, as it is saved. */
export function savedAlbum(device: Device): SavedAlbum | undefined {
  const { folders }: { folders: SavedAlbum[] } = JSON.parse(savedText(device));
  return folders[0];
}

export function albumOf(device: Device): SavedAlbum {
  const album = savedAlbum(device);
  if (!album) throw new Error("the device has no album");
  return album;
}

/** The device's own drive in the album, to write what the app never does. */
export async function ownAlbumDrive(device: Device): Promise<Drive> {
  const { driveKey } = albumOf(device);
  const albumKey = albumKeyIn(savedText(device), { driveKey });
  const [error, drive] = await device.deps.drives.open(driveKey, { timeoutMs: 5_000, albumKey });
  if (error) throw error;
  return drive;
}

type HeardPhone = { heardAt?: number; followedAt?: number; answers?: unknown[] };

function phonesFile({ deps }: Device): string {
  return join(deps.storageDir, "new-phones.json");
}

export function phonesHeardOf(device: Device): HeardPhone[] {
  const { fs } = device.deps;
  const file = phonesFile(device);
  if (!fs.existsSync(file)) return [];
  const { phones }: { phones: HeardPhone[] } = JSON.parse(String(fs.readFileSync(file, "utf8")));
  return phones;
}

interface ShutOutOptions {
  computer: Device;
}

/** Whether the device heard that a person's computer is no longer theirs. */
export function isToldShutOut(device: Device, options: ShutOutOptions): boolean {
  const { fs, storageDir } = device.deps;
  const text = String(fs.readFileSync(join(storageDir, "devices.json"), "utf8"));
  const { people }: { people: { shutOut: string[] }[] } = JSON.parse(text);
  return people.some(({ shutOut }) => shutOut.includes(identityOf(options.computer)));
}

/** Starts the device a day after it heard of the new phone. */
export async function startNextDay(device: Device, options: StartOptions = {}): Promise<Device> {
  if (open.includes(device)) await stop(device);
  const phones = phonesHeardOf(device).map((phone) => {
    return { ...phone, heardAt: (phone.heardAt ?? Date.now()) - DAY_MS, followedAt: Date.now() };
  });
  const { fs } = device.deps;
  const file = phonesFile(device);
  const saved: object = JSON.parse(String(fs.readFileSync(file, "utf8")));
  fs.writeFileSync(file, JSON.stringify({ ...saved, phones }));
  return startAgain(device, options);
}

export async function addPhoto(device: Device, name: string): Promise<void> {
  const [error] = await device.store.addBytes(name, smallPhoto(...Buffer.from(name)));
  if (error) throw error;
}

interface AddPhotoWithSmallCopyOptions {
  name: string;
}

/** The same as a phone's app adds it: with the small picture that a photo needs to go out of the app. */
export async function addPhotoWithSmallCopy(
  device: Device,
  options: AddPhotoWithSmallCopyOptions,
): Promise<void> {
  const { name } = options;
  const { fs, cacheDir } = device.deps;
  const [shared, thumb] = [join(cacheDir, name), join(cacheDir, `small-${name}`)];
  fs.writeFileSync(shared, smallPhoto(...Buffer.from(name)));
  fs.writeFileSync(thumb, smallPhoto(1));
  const [error] = await device.store.add(shared, name, albumOf(device).id, { thumb });
  if (error) throw error;
}

interface PutOwnPhotoOptions {
  name: string;
  /** A real picture, for a test that takes it out of the app again. */
  picture?: Buffer;
  extra?: Record<string, unknown>;
}

interface AddInAlbumOptions {
  device: Device;
  name: string;
  kind?: "originals";
  haveSmallCopies?: boolean;
}

/** Adds a photo as the app does, or as an Originals album keeps it when it takes no copy from the app. */
function addInAlbum(options: AddInAlbumOptions): Promise<void> {
  const { device, name, kind, haveSmallCopies } = options;
  if (kind) return putOwnPhoto(device, { name });
  if (haveSmallCopies) return addPhotoWithSmallCopy(device, { name });
  return addPhoto(device, name);
}

/** The photo as an Originals album keeps it, written to the device's own drive, since the album takes no copy from the app. */
export async function putOwnPhoto(device: Device, options: PutOwnPhotoOptions): Promise<void> {
  const { name, picture, extra = {} } = options;
  const drive = await ownAlbumDrive(device);
  const bytes = picture ?? Buffer.from(name);
  const original = {
    v: 1,
    format: "jpeg",
    bytes: bytes.length,
    width: 400,
    height: 300,
    hdr: "no",
  };
  const metadata = {
    addedAt: 5,
    name,
    mime: "image/jpeg",
    takenAt: "2024-07-01T12:00:00",
    original,
    ...extra,
  };
  await drive.put(`/photos/${name}`, bytes, { metadata });
}

export async function photosOn({ store }: Device): Promise<string[]> {
  const photos = await store.list({ all: true });
  const names = photos.map(({ name }) => name);
  return names.toSorted();
}

export async function expectPhotos(devices: Device[], names: string[]): Promise<void> {
  const sorted = names.toSorted();
  await Promise.all(
    devices.map((device) => expect.poll(() => photosOn(device), WAIT).toEqual(sorted)),
  );
}

export async function peopleOn({ store }: Device): Promise<string[]> {
  const { members }: { members: { name: string }[] } = await store.status();
  const names = members.map(({ name }) => name);
  return names.toSorted();
}

/** Whether the Admin is told that no computer takes requests. */
export async function hasNoHelper({ store }: Device): Promise<boolean> {
  const { folders } = await store.folders();
  return folders.some((folder) => folder.hasNoHelper);
}

/** Whether the device says that the album's Admin was the lost phone it replaced. */
export async function isLedByLostPhone({ store }: Device): Promise<boolean> {
  const { folders } = await store.folders();
  return folders[0]?.ledByLostPhone === "yours";
}

/** Long enough for anything that is on its way to arrive. */
export function settle(): Promise<void> {
  return new Promise((done) => setTimeout(done, 2_500));
}

interface ComputerOptions {
  computer: Device;
}

export async function addComputer(phone: Device, options: ComputerOptions): Promise<void> {
  const [shown, adding] = await Promise.all([
    options.computer.store.computers(),
    phone.store.computers(),
  ]);
  shown.showCode();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer, name } = code;
  adding.add({ secret, computer, name });
  await expect.poll(() => adding.read().adding?.state, WAIT).toBe("added");
}

export async function bring(fresh: Device, options: ComputerOptions): Promise<void> {
  const [shown, bringing] = await Promise.all([
    options.computer.store.newPhoneCodes(),
    fresh.store.newPhoneCodes(),
  ]);
  shown.showCode();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer, name } = code;
  bringing.bring({ secret, computer, name });
  await expect.poll(() => bringing.read().bringing?.state, WAIT).toBe("came");
}

interface AnswerOptions {
  /** Yes: the new phone is this person's. */
  isMine: boolean;
}

/** What the old phone says about the new one. */
export async function answer(phone: Device, options: AnswerOptions): Promise<void> {
  const codes = await phone.store.newPhoneCodes();
  await expect.poll(() => codes.read().questions.length, WAIT).toBe(1);
  const about = codes.read().questions[0]?.phone ?? "";
  expect(await codes.answer({ phone: about, isMine: options.isMine })).toBeUndefined();
}

interface LetInOptions {
  hub: FakeHub;
  name: string;
}

/** Somebody new, whom the Admin lets into the album. */
export async function letIn(admin: Device, options: LetInOptions): Promise<Device> {
  const { hub, name } = options;
  const device = await start(fakeStoreDeps({ hub, deviceName: name }));
  const { id, shareKey } = albumOf(admin);
  await joinAsMember(admin.store, id, device.store, shareKey);
  return device;
}

export interface LostPhone {
  hub: FakeHub;
  /** The old phone, which is off. */
  ada: Device;
  fresh: Device;
  ben: Device;
  mac: Device;
}

interface LostPhoneOptions {
  /** What happens in the album before the phone is lost, when the computer has everything. */
  /** Returns the names of the photos it adds to the album, which the others must list too. */
  beforeLost?(ada: Device, options: Pick<LostPhone, "hub">): Promise<string[] | undefined>;
  /** Both photos have a small copy, as those a phone's app adds. */
  haveSmallCopies?: boolean;
  /** What the new phone does while nobody decided yet that it is the person's. */
  whileWaiting?(fresh: Device): Promise<void>;
  /** Ben has heard of the new phone, and is off since. */
  benIsOff?: boolean;
  /** The kind the album is made as; "originals" keeps every photo as it was picked. */
  kind?: "originals";
}

/** Everybody follows the new phone, and nobody leads the album any more. Everybody has "ada.jpg" and "ben.jpg". */
export async function lostPhone(options: LostPhoneOptions = {}): Promise<LostPhone> {
  const { beforeLost } = options;
  const hub = createFakeHub({ keepsOlderVersions: true });
  const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
  let mac = await start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true }));
  const [failed] = await ada.store.createFolder("Shared", { kind: options.kind });
  if (failed) throw failed;
  let ben = await letIn(ada, { hub, name: "Ben" });
  await addInAlbum({ device: ada, name: "ada.jpg", ...options });
  await addInAlbum({ device: ben, name: "ben.jpg", ...options });
  await addComputer(ada, { computer: mac });
  await expectPhotos([ada, ben], ["ada.jpg", "ben.jpg"]);
  const computer = mac;
  function photosOnMac(): Promise<string[]> {
    // The fakes do not look again at who gets what when a connection opens anew.
    setFakeNodeConnected({ hub, node: computer.deps.node, connected: true });
    return photosOn(computer);
  }
  await expect.poll(photosOnMac, WAIT).toEqual(["ada.jpg", "ben.jpg"]);
  const addedBeforeLost = (await beforeLost?.(ada, { hub })) ?? [];
  await stop(ada);

  let fresh = await start(fakeStoreDeps({ hub, deviceName: "Fresh" }));
  await bring(fresh, { computer: mac });
  await expect.poll(() => savedAlbum(fresh)?.shareKey, WAIT).toBe(albumOf(ben).shareKey);
  await expect.poll(() => phonesHeardOf(ben).length, WAIT).toBe(1);
  await options.whileWaiting?.(fresh);
  fresh = await startNextDay(fresh);
  mac = await startNextDay(mac);
  if (options.benIsOff) {
    await stop(ben);
    setFakeNodeConnected({ hub, node: ben.deps.node, connected: false });
  } else ben = await startNextDay(ben);
  const newPhone = fresh;
  await expect.poll(() => isLedByLostPhone(newPhone), WAIT).toBe(true);
  const names = ["ada.jpg", "ben.jpg", ...addedBeforeLost];
  await expectPhotos([fresh, mac, ...(options.benIsOff ? [] : [ben])], names);
  return { hub, ada, fresh, ben, mac };
}

/** An album the new phone made, with Ben in it and whoever else is let in. */
export async function albumOfNewPhone(scene: LostPhone): Promise<{ id: string; shareKey: string }> {
  const [failed, made] = await scene.fresh.store.createFolder("Again");
  if (failed) throw failed;
  const { id, shareKey } = made.folder;
  await joinAsMember(scene.fresh.store, id, scene.ben.store, shareKey);
  return { id, shareKey };
}
