/**
 * An album an earlier version handed to a new Admin gets a new key once, at the new Admin's next
 * start, or as soon as their open phone finds it is the Admin: the earlier Admin still holds the old one. Everyone else follows it as after a Remove.
 */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { handOver, type HandoverPhone } from "./fakes/handed-over-album.ts";

interface SavedAlbum {
  name: string;
  shareKey: string;
  adminChain?: string[];
  albumKeys?: { id: string }[];
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string): HandoverPhone {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  return { deps, store: createPhotoStore(deps) };
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!(await done()) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  expect(await done()).toBe(true);
}

async function restart(p: HandoverPhone): Promise<void> {
  await p.store.close();
  p.deps = restarted(p.deps);
  p.store = createPhotoStore(p.deps);
  await p.store.ready();
}

const trip = async (p: HandoverPhone) =>
  (await p.store.folders()).folders.find((folder) => folder.name === "Trip");
const photoNames = async (p: HandoverPhone) =>
  (await p.store.list()).map((photo) => photo.name).sort();

function savedTrip(p: HandoverPhone): SavedAlbum {
  const saved: { folders: SavedAlbum[] } = JSON.parse(
    String(p.deps.fs.readFileSync(join(p.deps.storageDir, "justus.json"), "utf8")),
  );
  const album = saved.folders.find((folder) => folder.name === "Trip");
  if (!album) throw new Error("album not saved");
  return album;
}
const keyIds = (p: HandoverPhone) => (savedTrip(p).albumKeys ?? []).map((key) => key.id);

/** Ada made "Trip" with Ben and Cleo, and added a photo. */
async function scene() {
  const hub = createFakeHub();
  const [ada, ben, cleo] = [phone(hub, "Ada"), phone(hub, "Ben"), phone(hub, "Cleo")];
  for (const p of [ada, ben, cleo]) await p.store.ready();
  const { id: folderId, shareKey } = (await ada.store.createFolder("Trip"))[1]!.folder;
  for (const p of [ben, cleo]) await joinAsMember(ada.store, folderId, p.store, shareKey);
  await until(async () => {
    const { members } = await ada.store.status();
    return members.length === 3 && members.every((m: { identity?: string }) => m.identity);
  });
  await ada.store.addBytes("ada.jpg", new Uint8Array([7, 8, 9]));
  for (const p of [ben, cleo]) await until(async () => (await photoNames(p)).length === 1);
  const close = () => Promise.all([ada, ben, cleo].map((p) => p.store.close()));
  return { hub, ada, ben, cleo, folderId, close };
}

it("gets a new key at the new Admin's next start, and the others follow with every photo", async () => {
  const s = await scene();
  const adaKeys = keyIds(s.ada);
  await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
  await until(async () => (await trip(s.ben))?.role === "creator");
  await until(async () => (await trip(s.ada)) === undefined);

  await restart(s.ben);
  await until(() => !adaKeys.includes(keyIds(s.ben)[0] ?? adaKeys[0]!));
  expect(savedTrip(s.ben).adminChain).toBeUndefined();
  await s.ben.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
  await until(async () => (await photoNames(s.cleo)).length === 2);
  expect(await photoNames(s.cleo)).toEqual(["ada.jpg", "after.jpg"]);
  expect(keyIds(s.cleo)[0]).toBe(keyIds(s.ben)[0]);

  // Once is enough: the start after makes no other key.
  const [newKey] = keyIds(s.ben);
  await restart(s.ben);
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(keyIds(s.ben)[0]).toBe(newKey);
  await s.close();
}, 60_000);

it("gets the new key at once when the new Admin's phone, already open, finds it is the Admin", async () => {
  const album = await scene();
  const { ada, ben, cleo, folderId } = album;
  const [adaKey] = keyIds(ada);
  await handOver({
    from: ada,
    to: ben,
    folderId,
    prepare(opened) {
      if (opened === ben) ben.makesKeys = true;
    },
  });
  await until(() => ![adaKey, undefined].includes(keyIds(ben)[0]));
  await until(async () => (await trip(ada)) === undefined);
  await ben.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
  await until(async () => (await photoNames(cleo)).length === 2);
  expect(await photoNames(cleo)).toEqual(["ada.jpg", "after.jpg"]);
  await album.close();
}, 60_000);

it("is found by a phone that was off through the handover and the new key", async () => {
  const s = await scene();
  const adaKeys = keyIds(s.ada);
  await s.cleo.store.close();
  await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
  await until(async () => (await trip(s.ben))?.role === "creator");
  await until(async () => (await trip(s.ada)) === undefined);
  await restart(s.ben);
  await until(() => !adaKeys.includes(keyIds(s.ben)[0] ?? adaKeys[0]!));
  await s.ben.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));

  s.cleo.deps = restarted(s.cleo.deps);
  s.cleo.store = createPhotoStore(s.cleo.deps);
  await s.cleo.store.ready();
  await until(async () => (await photoNames(s.cleo)).includes("after.jpg"));
  expect(await photoNames(s.cleo)).toEqual(["ada.jpg", "after.jpg"]);
  await s.close();
}, 60_000);
