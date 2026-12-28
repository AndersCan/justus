/** Real phones share the untouched files of an Originals album. */
import { afterEach, expect, it } from "vite-plus/test";
import {
  addTo,
  cachedSizes,
  findPhoto,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  type Phone,
  removeAndReturn,
  untilPhoto,
} from "./originals-album.ts";
import { gridPicture, photoOf } from "./originals-files.ts";
import { ok } from "./p2p-old-drives.helpers.ts";
import { eventually, openWithHeldKey } from "./real-peers.ts";
import { MP4, videoOn } from "./video-album.ts";

const NAME = "beach.jpg";
const albums: OriginalsAlbum[] = [];

afterEach(async () => {
  await Promise.all(albums.splice(0).map(({ net }) => net.destroy()));
});

async function newAlbum(): Promise<OriginalsAlbum> {
  const album = await originalsAlbum();
  albums.push(album);
  return album;
}

async function namesOn(phone: Phone): Promise<string[]> {
  const photos = await phone.peer.store.list();
  const names = photos.map(({ name }) => name);
  return names.toSorted();
}

it("shares a photo byte for byte, with no second copy in the cache of either phone", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  const bytes = photoOf(3_000, 1);

  const { photo, wasHere } = await addTo(ada, { name: NAME, bytes });
  expect(wasHere).toBeUndefined();
  expect(photo).toMatchObject({ mime: "image/jpeg", mine: true, holders: { here: true } });
  expect(photo.original).toMatchObject({ format: "jpeg", bytes: bytes.length, width: 400 });
  expect(photo.originalState).toBeUndefined();

  const listed = await untilPhoto(ben, {
    name: NAME,
    isReady: ({ originalState }) => originalState === undefined,
  });
  expect(listed.holders).toMatchObject({ here: false });
  const small = await load(ben, listed.thumbUrl);
  expect(small.body.equals(gridPicture())).toBe(true);
  const opened = await load(ben, listed.url);
  expect(opened.status).toBe(200);
  expect(opened.headers["Content-Type"]).toBe("image/jpeg");
  expect(opened.body.equals(bytes)).toBe(true);
  const own = await load(ada, photo.url);
  expect(own.body.equals(bytes)).toBe(true);

  await untilPhoto(ben, { name: NAME, isReady: ({ holders }) => holders?.here === true });
  for (const phone of [ada, ben]) {
    expect(Math.max(0, ...cachedSizes(phone))).toBeLessThan(bytes.length / 2);
  }
  const told = ben.peer.changes.filter(({ cause }) => cause === "original");
  expect(told.map(({ original }) => original?.state)).toEqual(["fetching", undefined]);
}, 60_000);

it("does not store a photo that this phone has already from somebody else in the album", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  const bytes = photoOf(100, 2);
  const { photo } = await addTo(ada, { name: NAME, bytes });
  const { url } = await untilPhoto(ben, { name: NAME });
  expect((await load(ben, url)).status).toBe(200);

  const again = await addTo(ben, { name: "same.jpg", bytes });
  expect(again).toMatchObject({ wasHere: true, photo: { id: photo.id, mine: false } });
  expect(await findPhoto(ben, "same.jpg")).toBeUndefined();
  expect(cachedSizes(ben).filter((size) => size === bytes.length)).toEqual([]);
}, 60_000);

it("says that nobody has the photo while its phone is away, and loads it once that phone is back", async () => {
  const { ada, join, restart } = await newAlbum();
  const ben = await join("Ben");
  const bytes = photoOf(500, 3);
  await addTo(ada, { name: NAME, bytes });
  await untilPhoto(ben, { name: NAME, isReady: (photo) => photo.thumbUrl !== undefined });
  await ada.peer.stop();

  const { url } = await untilPhoto(ben, {
    name: NAME,
    isReady: ({ originalState }) => originalState === "nobodyHasIt",
  });
  const loading = load(ben, url);
  function lastTold() {
    return ben.peer.changes.findLast(({ cause }) => cause === "original")?.original;
  }
  await eventually(
    () => Promise.resolve(lastTold()),
    (told) => told?.state === "nobodyHasIt",
    "Ben's page hears that nobody has it",
  );
  await restart(ada);
  const loaded = await loading;
  expect(loaded.body.equals(bytes)).toBe(true);
  expect(lastTold()).toEqual({ id: expect.any(String) });
}, 90_000);

it("lets somebody removed come back with their photos, without one that is on no phone of theirs", async () => {
  const { ada, join } = await newAlbum();
  const cyrus = await join("Cyrus");
  const kept = photoOf(100, 4);
  await addTo(cyrus, { name: "kept.jpg", bytes: kept });
  const { photo: gone } = await addTo(cyrus, { name: "gone.jpg", bytes: photoOf(100, 5) });
  await Promise.all(["kept.jpg", "gone.jpg"].map((name) => untilPhoto(ada, { name })));
  const [failed, drive] = await openWithHeldKey(cyrus.peer, {
    key: gone.member.key,
    timeoutMs: 5_000,
  });
  if (failed) throw failed;
  await drive.clear(`/photos/${gone.id}.jpg`);

  const returned = await removeAndReturn(cyrus, { admin: ada, key: gone.member.key });
  await addTo(returned, { name: "new.jpg", bytes: photoOf(100, 6) });
  await Promise.all(["kept.jpg", "new.jpg"].map((name) => untilPhoto(ada, { name })));
  const { url } = await untilPhoto(ada, { name: "kept.jpg" });
  expect((await load(ada, url)).body.equals(kept)).toBe(true);
  const lists = await Promise.all([ada, returned].map(namesOn));
  expect(lists).toEqual([
    ["kept.jpg", "new.jpg"],
    ["kept.jpg", "new.jpg"],
  ]);
  const { member } = await untilPhoto(ada, { name: "kept.jpg" });
  expect(member.key).not.toBe(gone.member.key);
  await eventually(
    () => returned.peer.store.folders(),
    ({ folders }) => folders[0]?.photosLeftOut?.join() === "gone.jpg",
    "Cyrus reads what is not in the album any more",
  );
  await ok(returned.peer.store.dismissWhoLeft(returned.folderId));
  expect((await returned.peer.store.folders()).folders[0]?.photosLeftOut).toBeUndefined();
}, 120_000);

it("shares a video as in any other album", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  await ok(
    ada.peer.store.addVideo(videoOn(ada.peer, { name: "film.mp4", folderId: ada.folderId })),
  );
  const video = await untilPhoto(ben, { name: "film.mp4" });
  expect(video).toMatchObject({ mime: "video/mp4", size: MP4.length });
  expect(video.original).toBeUndefined();
  const { body } = await load(ben, video.url);
  expect(body.equals(MP4)).toBe(true);
}, 60_000);
