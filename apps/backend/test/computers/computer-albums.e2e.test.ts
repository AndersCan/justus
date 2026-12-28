/** Real phones: a person's computer gets their albums from their phone, and the photos from everybody in them. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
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
}

async function addPhoto(phone: Peer, options: AddPhotoOptions): Promise<void> {
  if (options.folderId) expect((await phone.store.setActive(options.folderId))[0]).toBeNull();
  const [error] = await phone.store.addBytes(options.name, new Uint8Array(200_000).fill(7));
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

  const [failed, created] = await ben.store.createFolder("Garden");
  if (failed) throw failed;
  await addPhoto(ben, { name: "own.jpg", folderId: created.folder.id });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg", "own.jpg"]);

  await ben.stop();
  await addPhoto(ada, { name: "later.jpg" });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg", "later.jpg", "own.jpg"]);
  expect(await albumsOn(mac)).toEqual(["Garden", "Shared"]);
}, 120_000);

it("keeps an album its person deleted for 30 days, with its photos", async () => {
  const net = await realNet();
  nets.push(net);
  const ben = await net.peer("Ben");
  const mac = await net.peer("Mac", undefined, { isUnmetered: true });
  const [failed, created] = await ben.store.createFolder("Garden");
  if (failed) throw failed;
  const { id } = created.folder;
  await addPhoto(ben, { name: "own.jpg", folderId: id });
  await addComputer(ben, { computer: mac });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["own.jpg"]);

  expect((await ben.store.deleteAlbum(id))[0]).toBeNull();
  await expect
    .poll(() => savedAlbum(mac, { name: "Garden" })?.endsAt, WAIT)
    .toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60_000);
  expect(await photosOn(mac)).toEqual(["own.jpg"]);

  await mac.stop();
  const restarted = await net.peer("Mac", mac.storageDir, { isUnmetered: true });
  await expect.poll(() => photosOn(restarted), WAIT).toEqual(["own.jpg"]);
}, 120_000);
