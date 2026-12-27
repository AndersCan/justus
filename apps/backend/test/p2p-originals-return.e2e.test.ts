/** Somebody who was removed comes back on a new drive, after they cleared photos of their own on their phone. */
import { afterEach, expect, it } from "vite-plus/test";
import {
  addTo,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  type Phone,
  removeAndReturn,
  untilPhoto,
} from "./originals-album.ts";
import { photoOf } from "./originals-files.ts";
import { eventually } from "./real-peers.ts";

const NAME = "cleared.jpg";
const BYTES = photoOf(500, 1);
const albums: OriginalsAlbum[] = [];

afterEach(async () => {
  await Promise.all(albums.splice(0).map(({ net }) => net.destroy()));
});

async function newAlbum(): Promise<OriginalsAlbum> {
  const album = await originalsAlbum();
  albums.push(album);
  return album;
}

/** `owner` adds a photo, `other` opens it, and `owner` clears it. Gives the owner's drive. */
async function clearedOn(owner: Phone, other: Phone): Promise<string> {
  const { photo } = await addTo(owner, { name: NAME, bytes: BYTES });
  const { url } = await untilPhoto(other, { name: NAME, isReady: ({ url: found }) => !!found });
  expect((await load(other, url)).status).toBe(200);
  await untilPhoto(owner, { name: NAME, isReady: ({ mark }) => mark === "elsewhere" });
  await eventually(
    async () => (await owner.peer.store.clearSpace({ folderId: owner.folderId }))[1],
    (result) => result?.cleared === 1,
    "the photo cleared",
  );
  return photo.member.key;
}

async function leftOutOn(phone: Phone): Promise<string[] | undefined> {
  const { folders } = await phone.peer.store.folders();
  return folders[0]?.photosLeftOut;
}

it("gets a cleared photo back from the phone that has it", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  const key = await clearedOn(ben, ada);

  const back = await removeAndReturn(ben, { admin: ada, key });
  const { url, thumbUrl, originalState } = await untilPhoto(back, {
    name: NAME,
    isReady: ({ member, holders }) => member.key !== key && holders?.here === true,
  });
  expect(originalState).toBeUndefined();
  expect((await load(back, url)).body.equals(BYTES)).toBe(true);
  expect(thumbUrl).toBeDefined();
  expect(await leftOutOn(back)).toBeUndefined();
  const onAda = await untilPhoto(ada, { name: NAME, isReady: ({ member }) => member.key !== key });
  expect((await load(ada, onAda.url)).body.equals(BYTES)).toBe(true);
}, 120_000);

it("names a cleared photo while the phone that has it is away, and gets it back later", async () => {
  const { ada, join, restart } = await newAlbum();
  const ben = await join("Ben");
  const cleo = await join("Cleo");
  const key = await clearedOn(ben, cleo);
  await cleo.peer.stop();

  const back = await removeAndReturn(ben, { admin: ada, key });
  await eventually(
    () => leftOutOn(back),
    (names) => names?.join() === NAME,
    "Ben reads which photo is not in the album any more",
  );
  await restart(cleo);
  const { url } = await untilPhoto(back, {
    name: NAME,
    isReady: ({ holders }) => holders?.here === true,
  });
  expect((await load(back, url)).body.equals(BYTES)).toBe(true);
  await eventually(
    () => leftOutOn(back),
    (names) => names === undefined,
    "the line goes",
  );
}, 180_000);
