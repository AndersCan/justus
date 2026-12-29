/**
 * A phone that was removed while part of another person's drive was still on its way: the version it keeps of
 * that drive is one it cannot read whole. It still has the photos that came before.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import { ensureHoldingMarker, markHeld } from "../src/photos/holders.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { smallPhoto } from "./small-photo.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

interface ArriveOptions {
  from: HyperDriveStore;
  /** Where the phone keeps its store. */
  dir: string;
  /** The blocks of its index that came. The bytes of its files all did. */
  index: number[];
}

/** Copies what arrived of `own` into the store in `to`. */
async function arrive(own: Drive, options: ArriveOptions): Promise<void> {
  const store: any = new Corestore(options.dir);
  const near: any = options.from.replicate(true);
  const far: any = store.replicate(false);
  near.pipe(far).pipe(near);
  const copy: any = new Hyperdrive(store, Buffer.from(own.key, "hex"));
  await copy.ready();
  for (const block of [0, ...options.index]) await copy.core.get(block);
  const { core } = await copy.getBlobs();
  await core.update();
  for (let block = 0; block < core.length; block++) await core.get(block);
  near.destroy();
  far.destroy();
  await copy.close();
  await store.close();
}

function text(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value));
}

interface PutPhotoOptions {
  id: string;
  /** Tells its bytes and its time from another one's. */
  own: number;
}

async function putPhoto(drive: Drive, options: PutPhotoOptions): Promise<void> {
  const { id, own } = options;
  const metadata = { addedAt: own, name: `${id}.jpg`, mime: "image/jpeg" };
  await drive.put(`/photos/${id}.jpg`, smallPhoto(own), { metadata });
}

it("a removed phone shows after a restart what it has of a drive whose newest part never came", async () => {
  const others = createHyperDriveStore(makeTmpDir("removed-others-"));
  const anna = await others.openOwn("anna");
  const ben = await others.openOwn("ben");
  await anna.put("/device.json", text({ name: "Anna" }));
  const members = { [ben.key]: { key: ben.key, name: "Ben" } };
  await anna.put("/members.json", text({ version: 1, members }));
  await ben.put("/device.json", text({ name: "Ben" }));
  await putPhoto(ben, { id: "beach", own: 1 });
  await putPhoto(ben, { id: "dinner", own: 2 });
  await ben.put("/holding/one", Buffer.from("1"));
  await ben.put("/device.json", text({ name: "Ben" }));

  const storageDir = makeTmpDir("removed-cleo-");
  const cacheDir = join(storageDir, "cache");
  mkdirSync(cacheDir);
  const dir = join(storageDir, "corestore");
  await arrive(anna, { from: others, dir, index: [1, 2] });
  // Block 4 never came.
  await arrive(ben, { from: others, dir, index: [1, 2, 3, 5] });
  await others.close();

  const drives = createHyperDriveStore(dir);
  const cleo = await drives.openOwn(`member/${anna.key}`);
  await ensureHoldingMarker(cleo);
  await markHeld(cleo, "beach");
  await markHeld(cleo, "dinner");
  await drives.release(cleo);
  const album = {
    id: "trip",
    name: "Trip",
    role: "reader",
    shareKey: anna.key,
    driveKey: "",
    createdAt: 0,
    notice: { kind: "removed" },
    keptUntil: { [ben.key]: 6 },
  };
  const state = { version: 2, name: "Cleo", activeFolderId: album.id, folders: [album] };
  writeFileSync(join(storageDir, "justus.json"), JSON.stringify(state));

  const server = new FakeLoopbackServer();
  const store = createPhotoStore(
    fakeStoreDeps({ storageDir, cacheDir, drives, fs: nodeFs, server }),
  );
  await store.ready();
  const photos = await store.list({ all: true });
  const answers = photos.map(async ({ name, url }) => {
    const { status } = await server.getForTest(new URL(url).pathname);
    return { name, status };
  });
  const shown = await Promise.all(answers);
  await store.close();
  expect(shown.sort((x, y) => x.name.localeCompare(y.name))).toEqual([
    { name: "beach.jpg", status: 200 },
    { name: "dinner.jpg", status: 200 },
  ]);
}, 30_000);
