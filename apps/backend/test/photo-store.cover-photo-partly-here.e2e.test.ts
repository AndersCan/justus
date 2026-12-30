/**
 * Real drives: the small picture of the Cover photo is whole on this phone, and a part of the newest index that leads
 * to it has not come. `drive.has` says no for such a file or runs out of time; the card still shows it.
 */
import * as nodeFs from "node:fs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { expect, it } from "vite-plus/test";
import { fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { smallPhoto } from "./small-photo.ts";
import { makeTmpDir } from "./tmp-dirs.ts";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";

/** The block of Ada's index that never came: the entry of another photo's small picture. */
const GAP = 7;

interface ArriveOptions {
  from: HyperDriveStore;
  dir: string;
  albumKey: Buffer;
}

/** Copies Ada's drive into the store in `dir`: every byte of its files, and its index but for the `GAP`. */
async function arrive(own: Drive, options: ArriveOptions): Promise<void> {
  const store: any = new Corestore(options.dir);
  const near: any = options.from.replicate(true);
  const far: any = store.replicate(false);
  near.pipe(far).pipe(near);
  const settings: any = { encryptionKey: options.albumKey };
  const copy: any = new Hyperdrive(store, Buffer.from(own.key, "hex"), settings);
  await copy.ready();
  for (let block = 0; block < own.version(); block++) {
    if (block !== GAP) await copy.core.get(block);
  }
  const { core } = await copy.getBlobs();
  await core.update();
  for (let block = 0; block < core.length; block++) await core.get(block);
  near.destroy();
  far.destroy();
  await copy.close();
  await store.close();
}

it("shows the Cover photo, whose small picture is here, while a part of the index is on its way", async () => {
  const storageDir = makeTmpDir("cover-ben-");
  const cacheDir = join(storageDir, "cache");
  mkdirSync(cacheDir);
  const dir = join(storageDir, "corestore");
  const adas = createHyperDriveStore(makeTmpDir("cover-ada-"));
  const [keyError, key] = adas.newAlbumKey();
  if (keyError) throw keyError;
  const albumKey = Buffer.from(key.key, "hex");
  const ada = await adas.openOwn("album", { albumKey });
  const before = createHyperDriveStore(dir);
  const benKey = await before.keyOf(`member/${ada.key}`);
  await before.close();

  const members = { [benKey]: { key: benKey, name: "Ben", addedAt: 1 } };
  const cover = `${ada.key}:d`;
  const texts: Record<string, unknown> = {
    "/device.json": { name: "Ada" },
    "/folder.json": { version: 1, name: "Hytta", cover },
    "/members.json": { version: 1, members },
    "/removed.json": { version: 1, removed: {} },
  };
  const addedAt: Record<string, number> = { a: 1, b: 2, d: 3, c: 4 };
  for (const path of [
    "/device.json",
    "/folder.json",
    "/photos/b.jpg",
    "/holding/2",
    "/thumbs/b.jpg",
    "/holding/1",
    "/thumbs/a.jpg",
    "/thumbs/c.jpg",
    "/photos/c.jpg",
    "/members.json",
    "/thumbs/d.jpg",
    "/photos/d.jpg",
    "/removed.json",
    "/photos/a.jpg",
    "/holding/1",
  ]) {
    const id = path.split("/")[2]?.[0] ?? "";
    const isPicture = path.endsWith(".jpg");
    const metadata = { thumb: true, addedAt: addedAt[id], name: `${id}.jpg`, mime: "image/jpeg" };
    const bytes = isPicture ? smallPhoto(1) : Buffer.from(JSON.stringify(texts[path] ?? 1));
    await ada.put(path, bytes, isPicture ? { metadata } : undefined);
  }
  await arrive(ada, { from: adas, dir, albumKey });
  // Cy's phone has as much as Ben's.
  const cysDir = makeTmpDir("cover-cysDrives-");
  await arrive(ada, { from: adas, dir: cysDir, albumKey });
  await adas.close();

  const album = {
    id: "hytta",
    name: "Hytta",
    role: "member",
    kind: "copies",
    shareKey: ada.key,
    driveKey: benKey,
    albumKeys: [key],
    createdAt: 0,
    cover,
  };
  const state = { version: 2, name: "Ben", activeFolderId: album.id, folders: [album] };
  writeFileSync(join(storageDir, "justus.json"), JSON.stringify(state));
  const drives = createHyperDriveStore(dir);
  const store = createPhotoStore(fakeStoreDeps({ storageDir, cacheDir, drives, fs: nodeFs }));
  await store.ready();
  const [openError, bens] = await drives.open(ada.key, { timeoutMs: 1_000, albumKey });
  if (openError) throw openError;

  const cysDrives = createHyperDriveStore(cysDir);
  await cysDrives.open(ada.key, { timeoutMs: 1_000, albumKey });
  const near: any = cysDrives.replicate(true);
  const far: any = drives.replicate(false);
  near.pipe(far).pipe(near);
  await expect.poll(() => bens.stats().peers).toBe(1);

  // What the test is about: the file is here, and the newest index alone cannot tell.
  const bytes = smallPhoto(1).byteLength;
  expect(await bens.wholeHere("/thumbs/d.jpg", { bytes })).toBe("here");
  expect(await bens.has("/thumbs/d.jpg").catch(() => false)).toBe(false);
  const photos = await store.list({ all: true });
  const seen = {
    photos: photos.map(({ id }) => id),
    marked: (await store.folders()).folders[0]?.cover === cover,
    onCard: photos.filter(({ isOnCard }) => isOnCard).map(({ id }) => id),
  };
  near.destroy();
  far.destroy();
  await store.close();
  await Promise.allSettled([cysDrives.close(), drives.close()]);
  expect(seen).toEqual({
    photos: ["c", "d", "b", "a"],
    marked: true,
    onCard: ["d"],
  });
}, 60_000);
