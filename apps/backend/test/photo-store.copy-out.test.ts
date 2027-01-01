/** A person's own photo becomes a plain file for the phone's share sheet; another person's never does. */
import { withTakenAt } from "../../../packages/core/src/photos/exif-date.ts";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";

const SHARED_COPY = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const SMALL_COPY = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]);

const stores: PhotoStore[] = [];
afterEach(async () => {
  await Promise.all(stores.splice(0).map((store) => store.close()));
});

function twoPhones() {
  const hub = createFakeHub();
  async function phone(deviceName: string) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
    const store = createPhotoStore(deps);
    stores.push(store);
    await store.ready();
    return { deps, store };
  }
  return Promise.all([phone("Ada"), phone("Ben")]);
}

type Phone = Awaited<ReturnType<typeof twoPhones>>[number];

async function addPhoto(phone: Phone, folderId: string) {
  const { deps, store } = phone;
  const shared = join(deps.cacheDir, "beach.jpg");
  const thumb = join(deps.cacheDir, "beach-thumb.jpg");
  deps.fs.writeFileSync(shared, SHARED_COPY);
  deps.fs.writeFileSync(thumb, SMALL_COPY);
  const options = { thumb, takenAt: "2024-07-01T12:00:00" };
  const [error, photo] = await store.add(shared, "Beach.heic", folderId, options);
  if (error) throw error;
  return photo;
}

function filesOf(phone: Phone, batch: string) {
  return phone.deps.fs.readdirSync(join(phone.deps.cacheDir, "shared-out", batch));
}

it("writes two photos of one share next to each other, and a new share clears them", async () => {
  const [ada] = await twoPhones();
  const [error, made] = await ada.store.createFolder("Hytta");
  if (error) throw error;
  const folderId = made.folder.id;
  const first = await addPhoto(ada, folderId);

  const [, one] = await ada.store.copyOut(first.id, { folderId, batch: "one" });
  expect(one?.name).toMatch(/^justus-2024-07-01-120000-[a-z0-9]+\.jpg$/);
  expect(filesOf(ada, "one")).toEqual([one?.name]);
  const file = join(ada.deps.cacheDir, "shared-out", "one", one?.name ?? "");
  expect(Buffer.from(ada.deps.fs.readFileSync(file))).toEqual(
    Buffer.from(withTakenAt(SHARED_COPY, { takenAt: "2024-07-01T12:00:00" })),
  );

  const [again] = await ada.store.copyOut(first.id, { folderId, batch: "two" });
  expect(again).toBeNull();
  expect(ada.deps.fs.existsSync(join(ada.deps.cacheDir, "shared-out", "one"))).toBe(false);
});

it("refuses a photo another person added", async () => {
  const [ada, ben] = await twoPhones();
  const [error, made] = await ada.store.createFolder("Hytta");
  if (error) throw error;
  const photo = await addPhoto(ada, made.folder.id);
  await joinAsMember(ada.store, made.folder.id, ben.store, made.folder.shareKey);
  const bens = (await ben.store.folders()).activeFolderId;

  const [refused] = await ben.store.copyOut(photo.id, { folderId: bens, batch: "one" });
  expect(refused?.code).toBe(PhotoError.NOT_FOUND);
  expect(ben.deps.fs.readdirSync(join(ben.deps.cacheDir, "shared-out", "one"))).toEqual([]);
});
