/** Phones and computers of one person and their friend, on fake disks and a fake network. */
import { join } from "node:path";
import { afterEach, expect } from "vite-plus/test";
import { SILENCE_MS } from "../../src/new-phone/new-phones.ts";
import { createPhotoStore, type PhotoStore } from "../../src/photo-store.ts";
import { type FakeStoreDeps, fakeStoreDeps, joinAsMember, restarted } from "./fake-store-deps.ts";
import { createFakeHub } from "./fake-world.ts";

export const WAIT = { timeout: 15_000, interval: 50 };

export type Device = { deps: FakeStoreDeps; store: PhotoStore };

const open: Device[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map(({ store }) => store.close()));
});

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

export async function startAgain(device: Device): Promise<Device> {
  await stop(device);
  return start(restarted(device.deps));
}

/** As if everything the stopped device heard of new phones was a day ago. */
export function aDayPassed(device: Device): void {
  const file = join(device.deps.storageDir, "new-phones.json");
  const text = String(device.deps.fs.readFileSync(file, "utf8"));
  const saved: { phones: { heardAt?: number }[] } = JSON.parse(text);
  for (const phone of saved.phones) if (phone.heardAt) phone.heardAt -= SILENCE_MS;
  device.deps.fs.writeFileSync(file, JSON.stringify(saved));
}

export async function albumsOn(device: Device) {
  const { folders } = await device.store.folders();
  return folders;
}

export async function photosOn(device: Device): Promise<string[]> {
  const photos = await device.store.list({ all: true });
  return photos.map(({ name }) => name).toSorted();
}

interface PhotoOptions {
  name: string;
  /** The album it goes in, when that is not the one shown. */
  album?: string;
}

export async function addPhoto(device: Device, options: PhotoOptions): Promise<void> {
  const { name, album } = options;
  const bytes = new Uint8Array(Buffer.from(name.padEnd(1_000, ".")));
  expect((await device.store.addBytes(name, bytes, album))[0]).toBeNull();
}

interface ComputerOptions {
  computer: Device;
}

/** The phone reads the code the computer shows. */
export async function addComputer(phone: Device, options: ComputerOptions): Promise<void> {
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
}

/** The computer names the new phone for the lost one. */
export async function bringBack(phone: Device, options: ComputerOptions): Promise<void> {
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

interface AnswerOptions {
  isMine: boolean;
}

export async function answerQuestion(old: Device, options: AnswerOptions): Promise<void> {
  const codes = await old.store.newPhoneCodes();
  await expect.poll(() => codes.read().questions.length, WAIT).toBe(1);
  const [question] = codes.read().questions;
  expect(await codes.answer({ phone: question?.phone ?? "", ...options })).toBeUndefined();
}

/** Ada's album with Ben in it, also on Ben's Mac. */
export async function albumOnMac() {
  const hub = createFakeHub();
  const [ada, ben, mac] = await Promise.all([
    start(fakeStoreDeps({ hub, deviceName: "Ada" })),
    start(fakeStoreDeps({ hub, deviceName: "Ben" })),
    start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true })),
  ]);
  const [failed, created] = await ada.store.createFolder("Shared");
  if (failed) throw failed;
  const { id, shareKey } = created.folder;
  await joinAsMember(ada.store, id, ben.store, shareKey);
  await addComputer(ben, { computer: mac });
  await expect.poll(async () => (await albumsOn(mac)).length, WAIT).toBe(1);
  return { hub, ada, ben, mac, id, shareKey };
}
