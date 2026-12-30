/** The Admin marks an album's Cover photo (ADR 0013): every phone in the album hears of it, and a card has a picture as long as one is here. */
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import type { WholeHereOptions } from "../src/ports/drive-store.ts";
import { fakeStoreDeps, joinAsMember, restarted } from "./fakes/fake-store-deps.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { gridPicture, photoOf } from "./originals-files.ts";

const FOLDER_PATH = "/folder.json";

const stores: PhotoStore[] = [];
afterEach(async () => {
  await Promise.all(stores.splice(0).map((store) => store.close()));
});

type Deps = ReturnType<typeof fakeStoreDeps>;

async function start(deps: Deps) {
  const store = createPhotoStore(deps);
  stores.push(store);
  await store.ready();
  return { deps, store };
}

type Phone = Awaited<ReturnType<typeof start>>;

interface PhoneOptions {
  deviceName: string;
}

type Hub = ReturnType<typeof createFakeHub>;

function phoneDeps(hub: Hub, options: PhoneOptions): Deps {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return fakeStoreDeps({ hub, node, deviceName: options.deviceName });
}

/** Ben's phone. The small picture of the photo that `away` names has not arrived on it. */
async function benWithout(hub: Hub, away: { id?: string }): Promise<Phone> {
  const deps = phoneDeps(hub, { deviceName: "Ben" });
  const { open } = deps.drives;
  deps.drives.open = async (...args: Parameters<typeof open>) => {
    const [failed, drive] = await open.apply(deps.drives, args);
    if (failed) return [failed, null];
    const partly: typeof drive = Object.create(drive);
    partly.wholeHere = async (path: string, options: WholeHereOptions) =>
      path === `/thumbs/${away.id}.jpg` ? "notHere" : drive.wholeHere(path, options);
    return [null, partly];
  };
  return start(deps);
}

interface AddOptions {
  folderId: string;
  name: string;
}

let photosMade = 0;

/** Adds a photo and answers with what names it as the Cover photo. */
async function addPhoto({ deps, store }: Phone, options: AddOptions): Promise<string> {
  const { folderId, name } = options;
  const dir = join(deps.cacheDir, "picked");
  deps.fs.mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  const thumb = join(dir, `thumb-${name}`);
  photosMade += 1;
  deps.fs.writeFileSync(file, photoOf(4, photosMade));
  deps.fs.writeFileSync(thumb, gridPicture());
  const [error, added] = await store.add(file, name, folderId, { thumb });
  if (error) throw error;
  // Photos added in the same millisecond have no newest one.
  await new Promise((resolve) => setTimeout(resolve, 5));
  return `${added.member.key}:${added.id}`;
}

/** The photo's own id. */
function idOf(cover: string): string {
  return cover.slice(cover.indexOf(":") + 1);
}

async function albumOn({ store }: Phone) {
  const { folders } = await store.folders();
  const album = folders.find((folder) => folder.name === "Hytta");
  if (!album) throw new Error("The album is not on this phone");
  return album;
}

/** The names of the photos the card on this phone shows: one, or none while no picture is here. */
async function onCard(held: Phone): Promise<string[]> {
  const { id } = await albumOn(held);
  const photos = await held.store.list({ all: true });
  return photos.filter((photo) => photo.folderId === id && photo.isOnCard).map(({ name }) => name);
}

function untilOnCard(held: Phone, options: { name: string }) {
  return vi.waitFor(async () => expect(await onCard(held)).toEqual([options.name]), {
    timeout: 5_000,
  });
}

function untilCover(held: Phone, options: { cover: string | undefined }) {
  return vi.waitFor(async () => expect((await albumOn(held)).cover).toBe(options.cover), {
    timeout: 5_000,
  });
}

/** Ada is the Admin of Hytta and Ben is in it. */
async function hytta() {
  const hub = createFakeHub();
  const away: { id?: string } = {};
  const ada = await start(phoneDeps(hub, { deviceName: "Ada" }));
  const ben = await benWithout(hub, away);
  const [error, made] = await ada.store.createFolder("Hytta");
  if (error) throw error;
  const { id: folderId, shareKey } = made.folder;
  await joinAsMember(ada.store, folderId, ben.store, shareKey);
  return { ada, ben, folderId, away };
}

/** The album's own file, on the drive only the Admin's phone writes. */
async function folderFile(admin: Phone) {
  const { shareKey } = await albumOn(admin);
  const { deps } = admin;
  const albumKey = albumKeyFor(deps, { driveKey: shareKey });
  const [failed, drive] = await deps.drives.open(shareKey, { timeoutMs: 100, albumKey });
  if (failed) throw failed;
  return { drive, text: (await drive.readSmall(FOLDER_PATH, 10_000)) ?? "" };
}

it("shows the marked photo on every phone, and the newest again once the mark is off", async () => {
  const { ada, ben, folderId } = await hytta();
  const cover = await addPhoto(ada, { folderId, name: "old.jpg" });
  await addPhoto(ada, { folderId, name: "new.jpg" });
  await untilOnCard(ben, { name: "new.jpg" });
  expect(await onCard(ada)).toEqual(["new.jpg"]);

  expect(await ada.store.setCover({ folderId, cover })).toEqual([null, { ok: true }]);
  expect((await albumOn(ada)).cover).toBe(cover);
  expect(await onCard(ada)).toEqual(["old.jpg"]);
  await untilCover(ben, { cover });
  await untilOnCard(ben, { name: "old.jpg" });

  expect(await ada.store.setCover({ folderId })).toEqual([null, { ok: true }]);
  expect(await onCard(ada)).toEqual(["new.jpg"]);
  await untilCover(ben, { cover: undefined });
  await untilOnCard(ben, { name: "new.jpg" });
});

it("shows the newest photo once the marked one is deleted", async () => {
  const { ada, ben, folderId } = await hytta();
  const cover = await addPhoto(ada, { folderId, name: "old.jpg" });
  await addPhoto(ada, { folderId, name: "new.jpg" });
  await ada.store.setCover({ folderId, cover });
  await untilOnCard(ben, { name: "old.jpg" });

  await ada.store.remove(idOf(cover), folderId);
  await untilOnCard(ada, { name: "new.jpg" });
  await untilOnCard(ben, { name: "new.jpg" });
});

it("shows the newest photo while the small picture of the marked one is not here", async () => {
  const { ada, ben, folderId, away } = await hytta();
  const cover = await addPhoto(ada, { folderId, name: "old.jpg" });
  await addPhoto(ada, { folderId, name: "new.jpg" });
  away.id = idOf(cover);
  await ada.store.setCover({ folderId, cover });
  await untilCover(ben, { cover });
  expect(await onCard(ben)).toEqual(["new.jpg"]);

  away.id = undefined;
  expect(await onCard(ben)).toEqual(["old.jpg"]);
});

it("without a mark, shows the newest photo whose small picture is here", async () => {
  const { ada, ben, folderId, away } = await hytta();
  await addPhoto(ada, { folderId, name: "old.jpg" });
  away.id = idOf(await addPhoto(ada, { folderId, name: "new.jpg" }));
  await untilOnCard(ben, { name: "old.jpg" });
});

it("shows somebody else's marked photo until they are removed", async () => {
  const { ada, ben, folderId } = await hytta();
  const { id } = await albumOn(ben);
  const cover = await addPhoto(ben, { folderId: id, name: "ben.jpg" });
  await addPhoto(ada, { folderId, name: "ada.jpg" });
  await untilOnCard(ben, { name: "ada.jpg" });

  await ada.store.setCover({ folderId, cover });
  await untilOnCard(ada, { name: "ben.jpg" });
  await untilOnCard(ben, { name: "ben.jpg" });

  const [refused] = await ada.store.removeMember(folderId, cover.slice(0, cover.indexOf(":")));
  expect(refused).toBeNull();
  await untilOnCard(ada, { name: "ada.jpg" });
});

it("keeps the mark after a restart of both phones, and hears of one that was not saved here", async () => {
  const { ada, ben, folderId } = await hytta();
  const cover = await addPhoto(ada, { folderId, name: "old.jpg" });
  const next = await addPhoto(ada, { folderId, name: "new.jpg" });
  await ada.store.setCover({ folderId, cover });
  await untilCover(ben, { cover });

  await ben.store.close();
  const benAgain = await start(restarted(ben.deps));
  expect((await albumOn(benAgain)).cover).toBe(cover);

  // The app stopped after it wrote the file and before it saved the album.
  const { drive, text } = await folderFile(ada);
  await drive.put(FOLDER_PATH, Buffer.from(text.replace(cover, next)));
  await ada.store.close();
  const adaAgain = await start(restarted(ada.deps));
  await untilCover(adaAgain, { cover: next });
});

it("keeps every other field of the album's file", async () => {
  const { ada, folderId } = await hytta();
  const before = await folderFile(ada);
  const cover = await addPhoto(ada, { folderId, name: "one.jpg" });
  await ada.store.setCover({ folderId, cover });
  const { text } = await folderFile(ada);
  expect(JSON.parse(text)).toEqual({ ...JSON.parse(before.text), cover });
});

it.each([
  { what: "malformed", cover: "not a photo" },
  { what: "huge", cover: `${"a".repeat(64)}:${"b".repeat(5_000)}` },
  { what: "no text", cover: { drive: "a", id: "b" } },
  { what: "of another album", cover: `${"a".repeat(64)}:mock-1` },
])("shows the newest photo when the file's Cover photo is $what", async ({ cover }) => {
  const { ada, ben, folderId } = await hytta();
  await addPhoto(ada, { folderId, name: "one.jpg" });
  await untilOnCard(ben, { name: "one.jpg" });
  const { drive, text } = await folderFile(ada);
  const file = { ...JSON.parse(text), name: "Hytta", cover };
  await drive.put(FOLDER_PATH, Buffer.from(JSON.stringify(file)));
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect(await onCard(ben)).toEqual(["one.jpg"]);
});

it("lets only the Admin mark, and only what names a photo", async () => {
  const { ada, ben, folderId } = await hytta();
  const cover = await addPhoto(ada, { folderId, name: "one.jpg" });
  const { id } = await albumOn(ben);
  const answers = [
    await ben.store.setCover({ folderId: id, cover }),
    await ada.store.setCover({ folderId, cover: "one.jpg" }),
    await ada.store.setCover({ folderId: "gone", cover }),
  ];
  expect(answers.map(([error]) => error?.code)).toEqual([
    PhotoError.NOT_CREATOR,
    PhotoError.INVALID_KEY,
    PhotoError.FOLDER_NOT_FOUND,
  ]);
  expect((await albumOn(ada)).cover).toBeUndefined();
});
