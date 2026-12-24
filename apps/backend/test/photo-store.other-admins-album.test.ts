/** A removed person who is the Admin of an album of their own, with somebody in both albums. */
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import {
  FakeLoopbackServer,
  type FakeStoreDeps,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import {
  addFakeNode,
  createFakeHub,
  type FakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { albumKeysIn } from "./p2p-scenarios.ts";

interface Phone {
  deps: FakeStoreDeps;
  store: PhotoStore;
}

interface Asked {
  by: Phone;
  drive: string;
}

const phones: Phone[] = [];
afterEach(async () => {
  await Promise.all(phones.splice(0).map(({ store }) => store.close()));
});

async function phone(hub: FakeHub, deviceName: string): Promise<Phone> {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  const made = { deps, store: createPhotoStore(deps) };
  phones.push(made);
  await made.store.ready();
  return made;
}

function savedText({ deps }: Phone): string {
  return String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
}

function albumOn(on: Phone, shareKey: string): any {
  return JSON.parse(savedText(on)).folders.find((each: any) => each.shareKey === shareKey);
}

/** Whether the phone gives `by` the drive now. */
function gives(on: Phone, { by, drive }: Asked): boolean {
  const { node, drives } = on.deps;
  return node.mayServe!({
    identity: by.store.identity(),
    discoveryKey: drives.discoveryKeyOf(drive),
  });
}

async function create(on: Phone, name: string) {
  const [error, made] = await on.store.createFolder(name);
  if (error) throw error;
  return made.folder;
}

/** The Admin's own album drive, which they can write anything on. */
async function driveOf(admin: Phone, shareKey: string) {
  const [hex] = albumKeysIn(savedText(admin), { driveKey: shareKey });
  const [error, drive] = await admin.deps.drives.open(shareKey, {
    timeoutMs: 1_000,
    albumKey: new Uint8Array(Buffer.from(hex!, "hex")),
  });
  if (error) throw error;
  return drive;
}

/** Ada's album with Wim, Vera and Pat. */
async function trip() {
  const hub = createFakeHub();
  const ada = await phone(hub, "Ada");
  const wim = await phone(hub, "Wim");
  const vera = await phone(hub, "Vera");
  const pat = await phone(hub, "Pat");
  const album = await create(ada, "Trip");
  const wims = await joinAsMember(ada.store, album.id, wim.store, album.shareKey);
  await joinAsMember(ada.store, album.id, vera.store, album.shareKey);
  const pats = await joinAsMember(ada.store, album.id, pat.store, album.shareKey);
  await expect.poll(() => gives(vera, { by: pat, drive: wims })).toBe(true);
  async function removePat(): Promise<void> {
    const [error] = await ada.store.removeMember(album.id, pats);
    if (error) throw error;
    await expect.poll(() => gives(vera, { by: pat, drive: wims })).toBe(false);
  }
  return { hub, ada, vera, pat, album, wims, removePat };
}

/** Asks at every turn of the event loop until the returned function is called, which gives how often it was a yes. */
function askAllTheTime(ask: () => boolean): () => number {
  let isAsking = true;
  let given = 0;
  function look() {
    if (!isAsking) return;
    if (ask()) given += 1;
    setImmediate(look);
  }
  look();
  return () => {
    isAsking = false;
    return given;
  };
}

it("a removed person who names the real Admin as the next one of their own album gets nobody in there a drive", async () => {
  const { hub, ada, vera, pat, album, wims, removePat } = await trip();
  const paz = await phone(hub, "Paz");
  const key = albumOn(pat, album.shareKey).albumKeys[0];
  pat.deps.drives.newAlbumKey = () => [null, { ...key }];
  const bait = await create(pat, "Bait");
  await joinAsMember(pat.store, bait.id, paz.store, bait.shareKey);
  await joinAsMember(pat.store, bait.id, vera.store, bait.shareKey);
  await removePat();

  const stop = askAllTheTime(() => gives(vera, { by: paz, drive: wims }));
  const drive = await driveOf(pat, bait.shareKey);
  const list = JSON.parse((await drive.readSmall("/members.json", 100_000))!);
  const [some] = Object.values<object>(list.members);
  list.members[album.shareKey] = { ...some, key: album.shareKey, name: "Ada" };
  await drive.put("/members.json", Buffer.from(JSON.stringify(list)));
  const next = { key: album.shareKey, identity: ada.store.identity(), name: "Ada" };
  await drive.put("/admin.json", Buffer.from(JSON.stringify({ version: 1, next, at: 1 })));
  // Vera's phone believes the note: the drive it names really is signed by Ada.
  await expect
    .poll(() => albumOn(vera, bait.shareKey).invite?.owner, { timeout: 10_000 })
    .toBe(ada.store.identity());
  expect(gives(vera, { by: paz, drive: wims })).toBe(false);
  expect(stop()).toBe(0);
}, 30_000);

it("a removed person whose own album names a drive of the old one gets it at no moment of a restart", async () => {
  const { ada, vera, pat, album, wims, removePat } = await trip();
  const bait = await create(pat, "Bait");
  await joinAsMember(pat.store, bait.id, vera.store, bait.shareKey);
  await removePat();
  const drive = await driveOf(pat, bait.shareKey);
  const earlier = { version: 1, earlier: [{ key: wims, name: "Wim" }] };
  await drive.put("/earlier.json", Buffer.from(JSON.stringify(earlier)));
  await expect
    .poll(() => albumOn(vera, bait.shareKey).earlier?.length, { timeout: 10_000 })
    .toBe(1);
  await vera.store.close();
  vera.deps = restarted(vera.deps);
  const { network } = vera.deps;
  const start = network.start.bind(network);
  const given: boolean[] = [];
  // No list was read yet when the first peer can ask.
  network.start = (...how: Parameters<typeof start>) => {
    start(...how);
    given.push(gives(vera, { by: pat, drive: wims }));
  };
  vera.store = createPhotoStore(vera.deps);
  await vera.store.ready();
  expect(given).toEqual([false]);
  await expect.poll(() => gives(vera, { by: ada, drive: album.shareKey })).toBe(true);
  expect(gives(vera, { by: pat, drive: wims })).toBe(false);
}, 30_000);
