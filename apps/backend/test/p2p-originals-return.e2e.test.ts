/** Somebody who was removed comes back on a new drive, after they cleared photos of their own on their phone. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import {
  addTo,
  letBackIn,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  type Phone,
  removeAndReturn,
  untilPhoto,
} from "./originals-album.ts";
import { photoOf } from "./originals-files.ts";
import { ok } from "./p2p-old-drives.helpers.ts";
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
  await untilLeftOut(back);
  await restart(cleo);
  await untilBack(back);
}, 180_000);

function untilLeftOut(phone: Phone): Promise<string[] | undefined> {
  return eventually(
    () => leftOutOn(phone),
    (names) => names?.join() === NAME,
    "the photo that is not in the album any more",
  );
}

async function untilBack(phone: Phone): Promise<void> {
  const { url } = await untilPhoto(phone, {
    name: NAME,
    isReady: ({ holders }) => holders?.here === true,
  });
  expect((await load(phone, url)).body.equals(BYTES)).toBe(true);
  await eventually(
    () => leftOutOn(phone),
    (names) => names === undefined,
    "the line goes",
  );
}

/** Ben cleared his photo, which Cleo has. Ada removes him, and Cleo's phone hears it and is closed. */
async function removedAndHeard() {
  const album = await newAlbum();
  const { ada } = album;
  const ben = await album.join("Ben");
  const cleo = await album.join("Cleo");
  const key = await clearedOn(ben, cleo);
  const identity = ben.peer.store.identity() ?? "";
  await ok(ada.peer.store.removeMember(ada.folderId, key));
  await eventually(
    async () => savedAlbum(cleo),
    ({ standings, holders }) =>
      standings?.[identity]?.name === "removed" && holders?.[key] === undefined,
    "Cleo's phone hears the Remove, and reads the lists without Ben",
  );
  await cleo.peer.stop();
  return { ...album, ben, cleo, key, identity };
}

interface SavedAlbum {
  standings?: Record<string, { name: string }>;
  /** Drive key to identity. */
  holders?: Record<string, string>;
}

/** The phone's only album, as it is on its disk. */
function savedAlbum(phone: Phone): SavedAlbum {
  const state = readFileSync(join(phone.peer.storageDir, "justus.json"), "utf8");
  const { folders } = JSON.parse(state) as { folders: SavedAlbum[] };
  return folders[0] ?? {};
}

it("gets it back from a phone that heard the Remove and was closed during the return", async () => {
  const { ada, ben, cleo, key, restart } = await removedAndHeard();
  const back = await letBackIn(ben, { admin: ada });
  await untilLeftOut(back);
  // The line is put away, the photo is not given up.
  await ok(back.peer.store.dismissWhoLeft(back.folderId));
  expect(await leftOutOn(back)).toBeUndefined();
  // A look that started before looks for 5 seconds.
  await new Promise((resolve) => setTimeout(resolve, 7_000));

  await restart(cleo);
  await untilBack(back);
  const photos = await back.peer.store.list({ all: true });
  expect(photos.map(({ name, member }) => [name, member.key === key])).toEqual([[NAME, false]]);
}, 180_000);

it("gives a removed person none of the drives that left the lists, also after a restart", async () => {
  const { ada, cleo, key, identity, restart } = await removedAndHeard();
  const { folders } = await ada.peer.store.folders();
  const albumDrives = [key, folders[0]?.shareKey];
  const cleoAgain = await restart(cleo);
  const asked = await eventually(
    async () => cleoAgain.peer.answers.filter((answer) => answer.identity === identity),
    (answers) => answers.some(({ drive }) => drive === key),
    "Ben's phone asks Cleo's for the drive he had",
  );
  const given = asked.filter(({ isServed, drive }) => isServed && albumDrives.includes(drive));
  expect(given).toEqual([]);
}, 180_000);

it("takes a photo that is picked again off the photos that were left out", async () => {
  const { ada, ben, restart, cleo } = await removedAndHeard();
  const back = await letBackIn(ben, { admin: ada });
  await untilLeftOut(back);
  const { photo } = await addTo(back, { name: NAME, bytes: BYTES });
  expect(await leftOutOn(back)).toBeUndefined();

  await restart(cleo);
  await untilPhoto(back, { name: NAME, isReady: ({ mark }) => mark !== undefined });
  for (const phone of [back, ada]) {
    const photos = await phone.peer.store.list({ all: true });
    expect(photos.map(({ id }) => id)).toEqual([photo.id]);
  }
}, 180_000);
