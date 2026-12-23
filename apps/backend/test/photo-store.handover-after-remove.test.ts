/** A handover right after a Remove: the album on the next Admin's phone still lists every photo, each once. */
import path from "node:path";
import { describe, it, expect } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import type { SyncStatus } from "./p2p-scenarios.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { handOver, type HandoverPhone } from "./fakes/handed-over-album.ts";

type Hub = ReturnType<typeof createFakeHub>;
type Member = SyncStatus["members"][number];
type Store = ReturnType<typeof createPhotoStore>;

async function until(check: () => boolean | Promise<boolean>, what: string) {
  await expect.poll(check, { timeout: 12_000, interval: 25, message: what }).toBe(true);
}

function phone(hub: Hub, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  const hold = holdListRead(deps.drives);
  return { deps, node, hold, store: createPhotoStore(deps) };
}

/** Once armed, the next read of the Admin's list of earlier drives gets its answer only when released. */
function holdListRead(drives: DriveStore) {
  let isArmed = false;
  const begun = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const open = drives.open.bind(drives);
  drives.open = async (...args) => {
    const [error, drive] = await open(...args);
    if (error) return [error, null];
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = async (file, ...rest) => {
      const text = await readSmall(file, ...rest);
      if (!isArmed || file !== "/earlier.json") return text;
      isArmed = false;
      begun.resolve();
      await held.promise;
      return text;
    };
    return [null, drive];
  };
  const arm = () => {
    isArmed = true;
  };
  return { arm, begun: begun.promise, release: () => held.resolve() };
}

type Deps = ReturnType<typeof fakeStoreDeps>;
const stateFileOf = (deps: Deps) => path.join(deps.storageDir, "justus.json");
const savedOn = (deps: Deps) => JSON.parse(deps.fs.readFileSync(stateFileOf(deps), "utf8"));

const albumOn = async (store: Store) => (await store.folders()).folders[0];
const namesOn = async (store: Store) =>
  (await store.list({ all: true })).map((photo) => photo.name).toSorted();

async function untilLists(store: Store, names: string[]) {
  await expect.poll(() => namesOn(store), { timeout: 12_000, interval: 25 }).toEqual(names);
}

async function add(store: Store, name: string, seed: number) {
  const album = await albumOn(store);
  const [error] = await store.addBytes(name, new Uint8Array([seed, 7, 7, seed]), album?.id);
  expect(error).toBeNull();
}

async function memberKey(store: Store, name: string): Promise<string> {
  const { members } = await store.status();
  return members.find((member: Member) => member.name === name)?.key ?? "";
}

async function handToBen(ada: HandoverPhone, ben: HandoverPhone) {
  const album = await albumOn(ada.store);
  await handOver({ from: ada, to: ben, folderId: album?.id ?? "" });
  await until(async () => (await albumOn(ben.store))?.role === "creator", "Ben is the Admin");
}

/** Ada's album with a photo each from Ada and Ben; `others` are in it too. */
async function adasAlbum(others: string[]) {
  const hub = createFakeHub();
  const ada = phone(hub, "Ada");
  const ben = phone(hub, "Ben");
  const rest = others.map((name) => phone(hub, name));
  await Promise.all([ada, ben, ...rest].map(({ store }) => store.ready()));
  const [, created] = await ada.store.createFolder("Trip");
  const { id = "", shareKey = "" } = created?.folder ?? {};
  for (const { store } of [ben, ...rest]) await joinThroughAsk(ada.store, id, store, shareKey);
  await until(async () => {
    const { members } = await ada.store.status();
    return members.length === rest.length + 2 && members.every(({ identity }: Member) => identity);
  }, "Ada knows everyone");
  await add(ada.store, "a.jpg", 1);
  await add(ben.store, "b.jpg", 2);
  for (const { store } of [ada, ben, ...rest]) await untilLists(store, ["a.jpg", "b.jpg"]);
  return { hub, ada, ben, rest, folderId: id };
}

describe("a handover right after a Remove", () => {
  it("lists the new Admin's own photos once, on his phone and on the others", async () => {
    const { ada, ben, rest, folderId } = await adasAlbum(["Cy", "Dan"]);
    const [cy, dan] = rest;
    const [error] = await ada.store.removeMember(folderId, await memberKey(ada.store, "Cy"));
    expect(error).toBeNull();
    await add(ada.store, "new.jpg", 3);
    await untilLists(ben.store, ["a.jpg", "b.jpg", "new.jpg"]);
    await handToBen(ada, ben);

    await untilLists(ben.store, ["a.jpg", "b.jpg", "new.jpg"]);
    if (dan) await untilLists(dan.store, ["a.jpg", "b.jpg", "new.jpg"]);
    for (const { store } of [ada, ben, ...rest]) await store.close();
    expect(cy).toBeDefined();
  }, 60_000);

  it("keeps the old Admin's photos when a read of her lists ends after the handover", async () => {
    const { hub, ada, ben } = await adasAlbum([]);
    ben.hold.arm();
    await add(ada.store, "new.jpg", 3);
    await ben.hold.begun;
    await handToBen(ada, ben);
    setFakeNodeConnected({ hub, node: ada.node, connected: false });
    ben.hold.release();
    // Long enough for the read that was held to be used.
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(savedOn(ben.deps).folders[0].earlier).toMatchObject([{ name: "Ada" }]);
    expect(await namesOn(ben.store)).toEqual(["a.jpg", "b.jpg", "new.jpg"]);
    for (const { store } of [ada, ben]) await store.close();
  }, 60_000);

  it("lists the old Admin's photos again at the next start of a phone that lost track of them", async () => {
    const { hub, ada, ben } = await adasAlbum([]);
    await handToBen(ada, ben);
    await untilLists(ben.store, ["a.jpg", "b.jpg"]);
    setFakeNodeConnected({ hub, node: ada.node, connected: false });
    await ben.store.close();
    const deps = restarted(ben.deps);
    const saved = savedOn(deps);
    expect(saved.folders[0].earlier).toHaveLength(1);
    delete saved.folders[0].earlier;
    deps.fs.writeFileSync(stateFileOf(deps), JSON.stringify(saved));

    const again = createPhotoStore(deps);
    await again.ready();
    await untilLists(again, ["a.jpg", "b.jpg"]);
    for (const store of [ada.store, again]) await store.close();
  }, 60_000);
});
