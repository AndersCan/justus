/**
 * An album an earlier version handed to a new Admin gets a new key once, at the new Admin's next
 * start, or as soon as their open phone finds it is the Admin: the earlier Admin still holds the old one. Everyone else follows it as after a Remove.
 */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import type { P2pEvent } from "../src/p2p-log.ts";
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

interface NamesOwnerOptions {
  owner: string;
}

/** Restarts the phone with a record as one saved it that followed Ada's last move only after she had handed the album on. Returns the reasons it gives for each move it then ignores. */
async function restartNaming(
  opened: HandoverPhone,
  options: NamesOwnerOptions,
): Promise<unknown[]> {
  await opened.store.close();
  const file = join(opened.deps.storageDir, "justus.json");
  const saved = JSON.parse(String(opened.deps.fs.readFileSync(file, "utf8")));
  for (const folder of saved.folders) folder.invite = { ...folder.invite, ...options };
  opened.deps.fs.writeFileSync(file, JSON.stringify(saved));
  opened.deps = restarted(opened.deps);
  const ignored: unknown[] = [];
  opened.deps.log = (entry: P2pEvent) => {
    if (entry.event === "move.ignored") ignored.push(entry.fields.reason);
  };
  opened.store = createPhotoStore(opened.deps);
  await opened.store.ready();
  return ignored;
}

/** Trip handed over by Ada to Ben, with Cleo's record still naming Ada. */
async function staleRecord() {
  const album = await scene();
  const { ada, ben, cleo, folderId } = album;
  const owner = (await trip(ada))?.invite?.owner;
  if (!owner) throw new Error("no link");
  await handOver({ from: ada, to: ben, folderId });
  await until(async () => (await trip(ada)) === undefined);
  await until(() => savedTrip(cleo).adminChain?.length === 2);
  return { ...album, owner };
}

function connections(opened: HandoverPhone) {
  const state: { identityDrive: string; connections: { conn: number; identityKey?: string }[] } =
    JSON.parse(JSON.stringify(opened.store.debugState()));
  return state;
}

interface ForgedOptions {
  to: HandoverPhone;
}

/** `from` tells `to` that Trip moved to an album of its own, as only the Admin may. */
async function sendForgedMove(from: HandoverPhone, options: ForgedOptions): Promise<void> {
  const { to } = options;
  const { identityDrive } = connections(to);
  const linksTo = () =>
    connections(from).connections.filter((c) => c.identityKey === identityDrive);
  await until(() => linksTo().length > 0);
  const [, made] = await from.store.createFolder("Trap");
  const code = made?.folder.invite?.code;
  if (!code) throw new Error("no trap");
  for (const { conn } of linksTo()) {
    await from.deps.network.sendAnswer(conn, {
      kind: "offer",
      code,
      albumName: "Trip",
      ownerName: "Ben",
      move: { from: [savedTrip(to).shareKey], role: "member" },
    });
  }
}

it("a phone whose record still names the earlier Admin follows when the new Admin changes the key", async () => {
  const album = await staleRecord();
  const { ben, cleo, owner } = album;
  await restartNaming(cleo, { owner });

  const handedOverKey = savedTrip(ben).shareKey;
  await restart(ben);
  await until(() => savedTrip(ben).shareKey !== handedOverKey);
  await until(() => savedTrip(cleo).shareKey === savedTrip(ben).shareKey);
  await ben.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
  await until(async () => (await photoNames(cleo)).includes("after.jpg"));
  await album.close();
}, 60_000);

it("a phone whose record still names the earlier Admin takes no move from her", async () => {
  const album = await staleRecord();
  const { ada, cleo, owner } = album;
  const ignored = await restartNaming(cleo, { owner });
  const { shareKey } = savedTrip(cleo);
  await sendForgedMove(ada, { to: cleo });
  await until(() => ignored.length > 0);
  expect(ignored[0]).toBe("not-admin");
  expect((await cleo.store.folders()).asks).toEqual([]);
  expect(savedTrip(cleo).shareKey).toBe(shareKey);
  await album.close();
}, 60_000);

it("a phone takes no move from a plain member or from a removed person", async () => {
  const album = await staleRecord();
  const { hub, ben, cleo, owner } = album;
  const dana = phone(hub, "Dana");
  await dana.store.ready();
  const own = await trip(ben);
  if (!own) throw new Error("no album");
  await joinAsMember(ben.store, own.id, dana.store, own.shareKey);
  const ignored = await restartNaming(cleo, { owner });
  await sendForgedMove(dana, { to: cleo });
  await until(() => ignored.length > 0);
  expect(ignored[0]).toBe("not-admin");

  const danaKey = (await ben.store.status()).members.find(
    (m: { name: string }) => m.name === "Dana",
  )?.key;
  ben.makesKeys = true;
  expect((await ben.store.removeMember(own.id, danaKey ?? ""))[0]).toBeNull();
  await until(() => savedTrip(cleo).shareKey === savedTrip(ben).shareKey);
  const { shareKey } = savedTrip(cleo);
  ignored.length = 0;
  await sendForgedMove(dana, { to: cleo });
  await until(() => ignored.length > 0);
  expect(ignored[0]).toBe("not-admin");
  expect(savedTrip(cleo).shareKey).toBe(shareKey);
  await Promise.all([album.close(), dana.store.close()]);
}, 60_000);
