/** A photo is copied to another album only by the phone that added it, as the small and shared copies the album already has. */
import { withTakenAt } from "../../../packages/core/src/photos/exif-date.ts";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";

const SHARED_COPY = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const SMALL_COPY = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]);
const TAKEN_AT = "2024-07-01T12:00:00";

const stores: PhotoStore[] = [];
afterEach(async () => {
  await Promise.all(stores.splice(0).map((store) => store.close()));
});

async function twoPhones() {
  const hub = createFakeHub();
  async function phone(deviceName: string) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const server = new FakeLoopbackServer();
    const deps = fakeStoreDeps({ hub, node, deviceName, server });
    const store = createPhotoStore(deps);
    stores.push(store);
    await store.ready();
    return { deps, store, server };
  }
  return { ada: await phone("Ada"), ben: await phone("Ben") };
}

type Phone = Awaited<ReturnType<typeof twoPhones>>["ada"];

async function newAlbum(phone: Phone, name: string) {
  const [error, made] = await phone.store.createFolder(name);
  if (error) throw error;
  return made.folder;
}

/** Adds a photo as a phone does: with the small copy it made. */
async function addPhoto(phone: Phone, folderId: string) {
  const { deps, store } = phone;
  const shared = join(deps.cacheDir, "beach.jpg");
  const thumb = join(deps.cacheDir, "beach-thumb.jpg");
  deps.fs.writeFileSync(shared, SHARED_COPY);
  deps.fs.writeFileSync(thumb, SMALL_COPY);
  const options = { thumb, takenAt: TAKEN_AT };
  const [error, photo] = await store.add(shared, "Beach.heic", folderId, options);
  if (error) throw error;
  return photo;
}

async function photosIn(phone: Phone, folderId: string) {
  const photos = await phone.store.list({ all: true });
  return photos.filter((photo) => photo.folderId === folderId);
}

async function bytesOf(phone: Phone, url: string) {
  const { body } = await phone.server.getForTest(new URL(url).pathname);
  return body;
}

it("copies the photo, its small copy, name and date, and leaves the first album as it was", async () => {
  const { ada } = await twoPhones();
  const hytta = await newAlbum(ada, "Hytta");
  const family = await newAlbum(ada, "Family");
  const photo = await addPhoto(ada, hytta.id);

  const [error, result] = await ada.store.copyTo(photo.id, {
    fromFolderId: hytta.id,
    toFolderId: family.id,
  });

  expect(error).toBeNull();
  expect(result).toEqual({ copied: true });
  const [copy, ...rest] = await photosIn(ada, family.id);
  expect(rest).toEqual([]);
  expect(copy).toMatchObject({ name: "Beach.heic", takenAt: TAKEN_AT, mine: true });
  expect(copy?.id).not.toBe(photo.id);
  expect(await bytesOf(ada, copy?.url ?? "")).toEqual(
    Buffer.from(withTakenAt(SHARED_COPY, { takenAt: TAKEN_AT })),
  );
  expect(await bytesOf(ada, copy?.thumbUrl ?? "")).toEqual(SMALL_COPY);
  expect((await photosIn(ada, hytta.id)).map(({ id }) => id)).toEqual([photo.id]);
});

it("copying it again, or adding the same photo after, makes no second one", async () => {
  const { ada } = await twoPhones();
  const hytta = await newAlbum(ada, "Hytta");
  const family = await newAlbum(ada, "Family");
  const photo = await addPhoto(ada, hytta.id);
  const albums = { fromFolderId: hytta.id, toFolderId: family.id };
  await ada.store.copyTo(photo.id, albums);

  const [, again] = await ada.store.copyTo(photo.id, albums);
  await addPhoto(ada, family.id);

  expect(again).toEqual({ copied: false });
  expect(await photosIn(ada, family.id)).toHaveLength(1);
});

it("refuses another person's photo, from the Admin and from someone who joined", async () => {
  const { ada, ben } = await twoPhones();
  const hytta = await newAlbum(ada, "Hytta");
  const adasOther = await newAlbum(ada, "Ada's other album");
  const bensOther = await newAlbum(ben, "Ben's other album");
  await joinAsMember(ada.store, hytta.id, ben.store, hytta.shareKey);
  const bensHytta = (await ben.store.folders()).folders.find(({ name }) => name === "Hytta");
  const bensHyttaId = bensHytta?.id ?? "";
  const adas = await addPhoto(ada, hytta.id);
  await ben.store.addBytes("ben.jpg", new Uint8Array([4, 5, 6]), bensHyttaId);
  await expect.poll(() => photosIn(ben, bensHyttaId), { timeout: 5_000 }).toHaveLength(2);
  await expect.poll(() => photosIn(ada, hytta.id), { timeout: 5_000 }).toHaveLength(2);
  const bens = (await photosIn(ada, hytta.id)).find(({ mine }) => !mine);

  const [benError] = await ben.store.copyTo(adas.id, {
    fromFolderId: bensHyttaId,
    toFolderId: bensOther.id,
  });
  const [adaError] = await ada.store.copyTo(bens?.id ?? "", {
    fromFolderId: hytta.id,
    toFolderId: adasOther.id,
  });

  expect(benError?.code).toBe(PhotoError.NOT_FOUND);
  expect(adaError?.code).toBe(PhotoError.NOT_FOUND);
  expect(await photosIn(ben, bensOther.id)).toEqual([]);
  expect(await photosIn(ada, adasOther.id)).toEqual([]);
});

it("refuses a photo that has no small copy, as it could be an original", async () => {
  const { ada } = await twoPhones();
  const hytta = await newAlbum(ada, "Hytta");
  const family = await newAlbum(ada, "Family");
  const [, raw] = await ada.store.addBytes("raw.jpg", new Uint8Array([7, 8]), hytta.id);

  const [error] = await ada.store.copyTo(raw?.id ?? "", {
    fromFolderId: hytta.id,
    toFolderId: family.id,
  });

  expect(error?.code).toBe(PhotoError.UNSUPPORTED_FORMAT);
  expect(await photosIn(ada, family.id)).toEqual([]);
});

it("refuses an album where this phone can only look", async () => {
  const { ada, ben } = await twoPhones();
  const hytta = await newAlbum(ada, "Hytta");
  const bensKey = await joinAsMember(ada.store, hytta.id, ben.store, hytta.shareKey);
  const own = await newAlbum(ben, "Ben's own");
  const photo = await addPhoto(ben, own.id);
  await ada.store.makeViewer(hytta.id, bensKey);
  async function bensHytta() {
    return (await ben.store.folders()).folders.find(({ name }) => name === "Hytta");
  }
  await expect.poll(async () => (await bensHytta())?.role, { timeout: 5_000 }).toBe("reader");

  const [error] = await ben.store.copyTo(photo.id, {
    fromFolderId: own.id,
    toFolderId: (await bensHytta())?.id ?? "",
  });

  expect(error?.code).toBe(PhotoError.NOT_A_MEMBER);
});
