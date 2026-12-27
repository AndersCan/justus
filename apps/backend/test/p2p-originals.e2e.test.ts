/** Real phones share the untouched files of an Originals album. */
import { afterEach, expect, it } from "vite-plus/test";
import {
  addTo,
  cachedSizes,
  findPhoto,
  GRID_PICTURE,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  photoOf,
  untilPhoto,
} from "./originals-album.ts";
import { eventually } from "./real-peers.ts";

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
  expect(small.body.equals(GRID_PICTURE)).toBe(true);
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

it("does not store a photo that somebody in the album added already", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  const bytes = photoOf(100, 2);
  const { photo } = await addTo(ada, { name: NAME, bytes });
  await untilPhoto(ben, { name: NAME });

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
  const lastTold = () => ben.peer.changes.findLast(({ cause }) => cause === "original")?.original;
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
