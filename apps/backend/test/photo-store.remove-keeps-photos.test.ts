/** After a Remove that did not go well, and a restart with every other phone off, the Admin's phone still has the bytes of every photo. */
import { expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import { join } from "node:path";
import type { P2pEvent } from "../src/p2p-log.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import type { PhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { handOver } from "./fakes/handed-over-album.ts";

type Phone = ReturnType<typeof fakeStoreDeps>;

interface SomeoneListed {
  name: string;
  key: string;
  identity?: string;
}

interface AddPhotoOptions {
  store: PhotoStore;
  phone: Phone;
  name: string;
}

function full(): Error {
  return new Error("ENOSPC: no space left on device");
}

async function until(isDone: () => boolean | Promise<boolean>): Promise<void> {
  await expect.poll(isDone, { timeout: 10_000, interval: 5 }).toBe(true);
}

/** The album's first key id as the phone saved it. */
function savedKeyId(phone: Phone, folderId: string): string | undefined {
  const saved: { folders: { id: string; albumKeys?: { id: string }[] }[] } = JSON.parse(
    phone.fs.readFileSync(join(phone.storageDir, "justus.json"), "utf8"),
  );
  return saved.folders.find((folder) => folder.id === folderId)?.albumKeys?.[0]?.id;
}

async function albumIdOf(store: PhotoStore): Promise<string> {
  return (await store.folders()).folders[0]?.id ?? "";
}

/** The value; fails the test when it is missing. */
function present<T>(value: T): NonNullable<T> {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value;
}

/** The album's photos without bytes on the drive they are listed on. */
async function photosWithoutBytes(store: PhotoStore, phone: Phone): Promise<string[]> {
  const missing: string[] = [];
  for (const photo of await store.list()) {
    const files = phone.node.replicas.get(photo.member.key)?.files ?? new Map();
    const file = [...files].find(([path]) => path.startsWith(`/photos/${photo.id}`))?.[1];
    if (!file || file.clearedSize !== undefined) missing.push(photo.name);
  }
  return missing;
}

interface PhotoBytesOnOptions {
  key: string;
}

function photoBytesOn(phone: Phone, options: PhotoBytesOnOptions): number {
  const files = phone.node.replicas.get(options.key)?.files ?? new Map();
  return [...files].filter(
    ([path, file]) => path.startsWith("/photos/") && file.clearedSize === undefined,
  ).length;
}

interface FailSavesOptions {
  isFull: (text: string) => boolean;
}

/** Makes every save of the phone's state fail while `isFull` says so for the text of the save. */
function failSaves(phone: Phone, options: FailSavesOptions): void {
  const write = phone.fs.writeFileSync.bind(phone.fs);
  phone.fs.writeFileSync = (...args: Parameters<typeof write>) => {
    if (String(args[0]).includes("justus.json") && options.isFull(String(args[1]))) throw full();
    return write(...args);
  };
}

/** Zoe made the album and handed it to Ada; Ben and Cy are in it. Zoe, Ada and Cy each added a photo. */
async function handedAlbum() {
  const hub = createFakeHub();
  function phone(deviceName: string): Phone {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({
      hub,
      node,
      deviceName,
      server: new FakeLoopbackServer(),
      log: ({ event, fields }: P2pEvent) => {
        if (deviceName === "Cy" && event === "move.cleared") clearedByCy.push(fields?.drive);
      },
    });
  }
  /** The drives whose photos Cy's phone cleared. */
  const clearedByCy: unknown[] = [];
  const phones = { zoe: phone("Zoe"), ada: phone("Ada"), ben: phone("Ben"), cy: phone("Cy") };
  const zoe = createPhotoStore(phones.zoe);
  let ada = createPhotoStore(phones.ada);
  const ben = createPhotoStore(phones.ben);
  const cyStore = createPhotoStore(phones.cy);
  const stores = [zoe, ada, ben, cyStore];
  await Promise.all(stores.map((store) => store.ready()));
  let added = 0;
  async function addPhoto(options: AddPhotoOptions) {
    added++;
    const file = join(options.phone.cacheDir, options.name);
    options.phone.fs.writeFileSync(file, new Uint8Array([1, 2, added]));
    const [error] = await options.store.add(file, options.name, await albumIdOf(options.store));
    expect(error).toBeNull();
  }
  const { id: zoeAlbum, shareKey } = present((await zoe.createFolder("Trip"))[1]).folder;
  await addPhoto({ store: zoe, phone: phones.zoe, name: "zoe.jpg" });
  await joinAsMember(zoe, zoeAlbum, ada, shareKey);
  const [from, to] = [
    { deps: phones.zoe, store: zoe },
    { deps: phones.ada, store: ada, makesKeys: false },
  ];
  await handOver({ from, to, folderId: zoeAlbum });
  to.makesKeys = true;
  ada = to.store;
  Object.assign(phones, { zoe: from.deps, ada: to.deps });
  stores.splice(0, 2, from.store, to.store);
  await until(async () => (await ada.folders()).folders[0]?.role === "creator");
  const folder = present((await ada.folders()).folders[0]);
  const benKey = await joinAsMember(ada, folder.id, ben, folder.shareKey);
  await joinAsMember(ada, folder.id, cyStore, folder.shareKey);
  await addPhoto({ store: ada, phone: phones.ada, name: "ada.jpg" });
  await addPhoto({ store: cyStore, phone: phones.cy, name: "cy.jpg" });
  await until(async () => (await ada.list()).length === 3);
  await until(async () => (await photosWithoutBytes(ada, phones.ada)).length === 0);
  await until(async () =>
    (await ada.status()).members.every((member: SomeoneListed) => member.identity !== undefined),
  );
  /** The drives a move fills on Ada's phone. */
  const targets: Drive[] = [];
  const openOwn = phones.ada.drives.openOwn.bind(phones.ada.drives);
  phones.ada.drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
    const drive = await openOwn(...args);
    if (String(args[0]).includes("/m1-")) targets.push(drive);
    return drive;
  };
  function othersOff(): void {
    for (const { node } of [phones.zoe, phones.ben, phones.cy]) {
      setFakeNodeConnected({ hub, node, connected: false });
    }
  }
  return {
    hub,
    phones,
    clearedByCy,
    stores,
    ada,
    cyStore,
    benKey,
    albumId: folder.id,
    targets,
    othersOff,
  };
}

async function namesIn(store: PhotoStore): Promise<string[]> {
  const names: string[] = [];
  for (const photo of await store.list()) names.push(photo.name);
  return names.sort();
}

function isNote(name: unknown): boolean {
  return String(name).includes("unfinished");
}

const NAMES = ["ada.jpg", "cy.jpg", "zoe.jpg"];
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 300));
}

async function expectAllPhotos(store: PhotoStore, phone: Phone): Promise<void> {
  expect(await namesIn(store)).toEqual(NAMES);
  expect(await photosWithoutBytes(store, phone)).toEqual([]);
}

it("keeps an earlier Admin's photos when they could not be copied, and clears them once a later Remove copied them", async () => {
  const { phones, stores, ada, benKey, albumId, othersOff } = await handedAlbum();
  othersOff();
  const zoeDrive = present((await ada.list()).find((photo) => photo.name === "zoe.jpg")).member.key;
  const openOwn = phones.ada.drives.openOwn;
  phones.ada.drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
    const drive = await openOwn(...args);
    if (!String(args[0]).endsWith("/a0")) return drive;
    function refuse(): Promise<never> {
      return Promise.reject(full());
    }
    return Object.assign(drive, { put: refuse, putStream: refuse });
  };
  expect((await ada.removeMember(albumId, benKey))[0]).toBeNull();
  await settled();
  await expectAllPhotos(ada, phones.ada);
  await ada.close();

  phones.ada.drives.openOwn = openOwn;
  const again = createPhotoStore(restarted(phones.ada));
  await again.ready();
  await settled();
  await expectAllPhotos(again, phones.ada);
  expect(photoBytesOn(phones.ada, { key: zoeDrive })).toBe(1);

  const cyKey = present(
    (await again.status()).members.find((member: SomeoneListed) => member.name === "Cy"),
  ).key;
  expect((await again.removeMember(albumId, cyKey))[0]).toBeNull();
  await until(() => photoBytesOn(phones.ada, { key: zoeDrive }) === 0);
  expect(await photosWithoutBytes(again, phones.ada)).toEqual([]);
  await Promise.all([again.close(), ...stores.map((store) => store.close())]);
}, 60_000);

it("changes nothing when the move cannot be saved, and the removal finishes by itself after a restart", async () => {
  const { phones, stores, ada, benKey, albumId, targets, othersOff } = await handedAlbum();
  othersOff();
  const keyIdBefore = savedKeyId(phones.ada, albumId);
  expect(keyIdBefore).toBeDefined();
  let isFull = true;
  failSaves(phones.ada, {
    isFull: (text) => isFull && targets.some((drive) => text.includes(drive.key)),
  });
  expect((await ada.removeMember(albumId, benKey))[0]).not.toBeNull();
  await settled();
  await expectAllPhotos(ada, phones.ada);
  expect(targets.length).toBeGreaterThan(0);
  for (const drive of targets) expect(photoBytesOn(phones.ada, { key: drive.key })).toBe(0);
  await ada.close();

  isFull = false;
  const again = createPhotoStore(restarted(phones.ada));
  await again.ready();
  await settled();
  await expectAllPhotos(again, phones.ada);
  await until(() => savedKeyId(phones.ada, albumId) !== keyIdBefore);
  await settled();
  expect(
    (await again.status()).members.some((member: SomeoneListed) => member.name === "Ben"),
  ).toBe(false);
  await expectAllPhotos(again, phones.ada);
  await Promise.all([again.close(), ...stores.map((store) => store.close())]);
}, 60_000);

it("a Collaborator who follows the move clears nothing until that can be saved", async () => {
  const { hub, phones, clearedByCy, stores, ada, cyStore, benKey, albumId, othersOff } =
    await handedAlbum();
  const cyDrive = present((await cyStore.list()).find((photo) => photo.name === "cy.jpg")).member
    .key;
  let isFull = true;
  failSaves(phones.cy, { isFull: () => isFull });
  expect((await ada.removeMember(albumId, benKey))[0]).toBeNull();
  await until(async () =>
    (await cyStore.list()).some((photo) => photo.name === "cy.jpg" && photo.member.key !== cyDrive),
  );
  await settled();
  expect(clearedByCy).toEqual([]);
  await cyStore.close();

  isFull = false;
  othersOff();
  setFakeNodeConnected({ hub, node: phones.ada.node, connected: false });
  const again = createPhotoStore(restarted(phones.cy));
  await again.ready();
  await settled();
  await expectAllPhotos(again, phones.cy);
  await Promise.all([again.close(), ...stores.map((store) => store.close())]);
}, 60_000);

it("a Collaborator who could not save the move gives the old space back once a later save works", async () => {
  const { hub, phones, stores, ada, cyStore, benKey, albumId, othersOff } = await handedAlbum();
  const { shareKey } = present((await cyStore.folders()).folders[0]);
  const cyDrive = present((await cyStore.list()).find((photo) => photo.name === "cy.jpg")).member
    .key;
  await until(() => photoBytesOn(phones.cy, { key: shareKey }) > 0);
  let isFull = true;
  failSaves(phones.cy, { isFull: () => isFull });
  expect((await ada.removeMember(albumId, benKey))[0]).toBeNull();
  await until(async () =>
    (await cyStore.list()).some((photo) => photo.name === "cy.jpg" && photo.member.key !== cyDrive),
  );
  await settled();
  expect(photoBytesOn(phones.cy, { key: shareKey })).toBeGreaterThan(0);
  expect(photoBytesOn(phones.cy, { key: cyDrive })).toBe(1);

  // Another phone would send the cleared photos back.
  othersOff();
  setFakeNodeConnected({ hub, node: phones.ada.node, connected: false });
  isFull = false;
  expect((await cyStore.setName("Cyrus"))[0]).toBeNull();
  await until(
    () =>
      photoBytesOn(phones.cy, { key: shareKey }) === 0 &&
      photoBytesOn(phones.cy, { key: cyDrive }) === 0,
  );
  expect(await namesIn(cyStore)).toEqual(NAMES);
  await Promise.all(stores.map((store) => store.close()));
}, 60_000);

it("a Remove right after a killed one deletes what the killed one copied", async () => {
  const { phones, stores, ada, benKey, albumId, targets, othersOff } = await handedAlbum();
  othersOff();
  const openOwn = phones.ada.drives.openOwn;
  const killed = new Promise<void>((resolve) => {
    phones.ada.drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
      const drive = await openOwn(...args);
      const put = drive.put.bind(drive);
      drive.put = (...file: Parameters<typeof put>) => {
        if (file[0] !== "/device.json") return put(...file);
        resolve();
        return new Promise<void>(() => {});
      };
      return drive;
    };
  });
  void ada.removeMember(albumId, benKey);
  await killed;
  const left = targets.map((drive) => drive.key);

  phones.ada.drives.openOwn = openOwn;
  const again = createPhotoStore(restarted(phones.ada));
  void again.ready();
  // Tapped as soon as the album is open: before the start-up cleaning had its turn.
  await until(async () => {
    const [error] = await again.removeMember(albumId, benKey);
    expect(error?.code ?? PhotoError.FOLDER_NOT_FOUND).toBe(PhotoError.FOLDER_NOT_FOUND);
    return !error;
  });
  await again.ready();
  await settled();
  for (const key of left) expect(phones.ada.node.replicas.get(key)?.files.size ?? 0).toBe(0);
  await expectAllPhotos(again, phones.ada);
  await Promise.all([again.close(), ...stores.map((store) => store.close())]);
}, 60_000);

it("a start deletes nothing the album uses when the note of a finished move is still there", async () => {
  const { phones, stores, ada, benKey, albumId, targets, othersOff } = await handedAlbum();
  othersOff();
  const unlink = phones.ada.fs.unlinkSync.bind(phones.ada.fs);
  phones.ada.fs.unlinkSync = (file: string) => {
    if (file.includes("unfinished")) throw new Error("io error");
    return unlink(file);
  };
  expect((await ada.removeMember(albumId, benKey))[0]).toBeNull();
  await settled();
  await ada.close();
  function notes() {
    return phones.ada.fs.readdirSync(phones.ada.storageDir).filter(isNote);
  }
  expect(notes()).toHaveLength(1);
  expect(targets.length).toBeGreaterThan(0);

  phones.ada.fs.unlinkSync = unlink;
  const again = createPhotoStore(restarted(phones.ada));
  await again.ready();
  await until(() => notes().length === 0);
  await expectAllPhotos(again, phones.ada);
  await Promise.all([again.close(), ...stores.map((store) => store.close())]);
}, 60_000);
