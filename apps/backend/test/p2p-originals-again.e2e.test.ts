/** Real phones pick a photo again that the album lists already: it never ends up on no phone. */
import { afterEach, expect, it } from "vite-plus/test";
import {
  addTo,
  findPhoto,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  type Phone,
  type PickOptions,
  untilPhoto,
} from "./originals-album.ts";
import { photoOf } from "./originals-files.ts";
import { ok } from "./p2p-old-drives.helpers.ts";
import { eventually } from "./real-peers.ts";

interface Member {
  key: string;
  name: string;
  connected: boolean;
}

const NAME = "beach.jpg";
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

/** Opens the photo as the page does and waits until its bytes are there. */
async function openOn(phone: Phone): Promise<void> {
  const { url } = await untilPhoto(phone, {
    name: NAME,
    isReady: (photo) => photo.url !== undefined,
  });
  expect((await load(phone, url)).status).toBe(200);
  await untilPhoto(phone, { name: NAME, isReady: ({ holders }) => holders?.here === true });
}

/** `owner`'s photo, which `other` has and `owner` cleared. */
async function clearedPhoto(owner: Phone, other: Phone): Promise<string> {
  const { photo } = await addTo(owner, { name: NAME, bytes: BYTES });
  await openOn(other);
  await clearOwn(owner, NAME);
  return photo.id;
}

/** Clears the photo once another phone has it. */
async function clearOwn(owner: Phone, name: string): Promise<void> {
  await untilPhoto(owner, { name, isReady: ({ mark }) => mark === "elsewhere" });
  await eventually(
    async () => (await owner.peer.store.clearSpace({ folderId: owner.folderId }))[1],
    (result) => result?.cleared === 1,
    "the photo cleared",
    30_000,
  );
}

async function isGone(phone: Phone, name: string): Promise<void> {
  await eventually(
    () => phone.peer.store.status(),
    ({ members }) => members.every((member: Member) => member.name !== name || !member.connected),
    `${name}'s phone away from ${phone.peer.name}'s`,
  );
}

async function memberKey(phone: Phone, name: string): Promise<string> {
  const { members } = await phone.peer.store.status();
  return members.find((member: Member) => member.name === name)?.key ?? "";
}

interface AddWithinOptions extends PickOptions {
  ms: number;
}

/** Fails when the add does not end in `ms`. */
function addWithin(phone: Phone, options: AddWithinOptions) {
  const { name, bytes, ms } = options;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${name} was not added in ${ms} ms`)), ms);
  });
  return Promise.race([addTo(phone, { name, bytes }), late]).finally(() => clearTimeout(timer));
}

it("stores a cleared photo again that was opened while no phone had it", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  const id = await clearedPhoto(ada, ben);
  const { addedAt } = await untilPhoto(ada, { name: NAME });
  await ben.peer.stop();
  await isGone(ada, "Ben");
  const { url } = await untilPhoto(ada, { name: NAME });
  const opening = load(ada, url);
  await untilPhoto(ada, { name: NAME, isReady: (photo) => photo.originalState === "nobodyHasIt" });

  const added = await addWithin(ada, { name: NAME, bytes: BYTES, ms: 20_000 });
  expect(added.wasHere).toBeUndefined();
  expect(added.photo).toMatchObject({ addedAt, holders: { here: true } });
  expect(added.photo.id).not.toBe(id);
  expect(await ada.peer.store.list({ all: true })).toHaveLength(1);
  await ada.peer.store.close();
  await opening.catch(() => {});
}, 90_000);

/** Ada's album once the only other person, whose phone stays connected and has the cleared photo, was removed. */
async function afterRemove() {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  await clearedPhoto(ada, ben);
  const [refused] = await ada.peer.store.removeMember(ada.folderId, await memberKey(ada, "Ben"));
  if (refused) throw refused;
  return ada;
}

it("does not wait for a removed person's phone when a cleared photo is added again", async () => {
  const ada = await afterRemove();
  const again = await addWithin(ada, { name: NAME, bytes: BYTES, ms: 20_000 });
  expect(again.wasHere).toBeUndefined();
  expect(again.photo.holders).toMatchObject({ here: true });
  await addWithin(ada, { name: "other.jpg", bytes: photoOf(100, 2), ms: 10_000 });
}, 90_000);

it("says that no phone has the photo when only a removed person has it", async () => {
  const ada = await afterRemove();
  const { url } = await untilPhoto(ada, { name: NAME });
  const opening = load(ada, url).catch(() => {});
  const isNowhere = (photo: { originalState?: string }) => photo.originalState === "nobodyHasIt";
  const listed = await untilPhoto(ada, { name: NAME, isReady: isNowhere });
  expect(listed.holders).toMatchObject({ here: false, others: [] });
  await ada.peer.store.close();
  await opening;
}, 90_000);

it("stores a cleared photo again when the phone that says it has it does not", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  const id = await clearedPhoto(ada, ben);
  const key = await memberKey(ben, "Ada");
  const albumKey = ben.peer.albumKeyOf(key);
  const [closed, drive] = await ben.peer.drives.open(key, { timeoutMs: 5_000, albumKey });
  if (closed) throw closed;
  await drive.clear(`/photos/${id}.jpg`);

  const again = await addWithin(ada, { name: NAME, bytes: BYTES, ms: 30_000 });
  expect(again.wasHere).toBeUndefined();
  expect(again.photo.holders).toMatchObject({ here: true });
}, 90_000);

it("fetches a cleared photo again from a phone that has it", async () => {
  const { ada, join } = await newAlbum();
  const id = await clearedPhoto(ada, await join("Ben"));
  const again = await addWithin(ada, { name: NAME, bytes: BYTES, ms: 20_000 });
  expect(again).toMatchObject({ wasHere: true, photo: { id, holders: { here: true } } });
}, 90_000);

it("adds a photo as its own when the phone of who added it is away and nobody else has it", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  const { photo } = await addTo(ben, { name: NAME, bytes: BYTES });
  await untilPhoto(ada, { name: NAME });
  await ben.peer.stop();
  await isGone(ada, "Ben");

  const added = await addWithin(ada, { name: "mine.jpg", bytes: BYTES, ms: 20_000 });
  expect(added.wasHere).toBeUndefined();
  expect(added.photo).toMatchObject({ mine: true, holders: { here: true } });
  expect((await findPhoto(ada, NAME))?.id).toBe(photo.id);
}, 60_000);

it("keeps a cleared photo cleared when it is a kind that no phone opens", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  const { peer, folderId } = ben;
  await ok(peer.store.setShownFormats(["jpeg"]));
  await ok(peer.store.setNetwork({ mobileData: false }));
  await ok(peer.store.setKeepAll({ folderId, isOn: true, mobileData: false }));
  const name = "raw.dng";
  const { photo } = await addTo(ada, { name, bytes: Buffer.alloc(200_000, 7) });
  expect(photo.original?.format).toBe("other");
  await untilPhoto(ben, { name, isReady: ({ holders }) => holders?.here === true });
  await clearOwn(ada, name);

  const { url } = await untilPhoto(ada, { name });
  await load(ada, url).catch(() => {});
  expect(await findPhoto(ada, name)).toMatchObject({ holders: { here: false } });
  expect((await findPhoto(ada, name))?.originalState).toBe("cleared");
}, 90_000);
