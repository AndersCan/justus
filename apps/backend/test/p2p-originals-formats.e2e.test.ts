/** Real phones: one that cannot show a HEIC photo gets the original, and makes a JPEG for its own screen. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join as joinPath } from "node:path";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { ConvertAnswer, ConvertJob, HostConvert } from "../src/originals/convert-port.ts";
import { DULL_JPEG, HEIC_PHOTO } from "./heic-photo.ts";
import {
  addTo,
  type AlbumOptions,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  type Phone,
  untilPhoto,
} from "./originals-album.ts";
import { ok } from "./p2p-old-drives.helpers.ts";
import { eventually } from "./real-peers.ts";

const NAME = "beach.heic";
const AS_JPEG = { type: "image/jpeg", body: Buffer.from(DULL_JPEG) };

const albums: OriginalsAlbum[] = [];

afterEach(async () => {
  await Promise.all(albums.splice(0).map(({ net }) => net.destroy()));
});

function converter() {
  return vi.fn<HostConvert>(({ out }: ConvertJob): Promise<ConvertAnswer> => {
    writeFileSync(out, DULL_JPEG);
    return Promise.resolve("made");
  });
}

/** An album whose Admin's phone shows HEIC. The page of whoever joins does not. */
async function newAlbum(options: AlbumOptions = {}) {
  const album = await originalsAlbum(options);
  albums.push(album);
  await ok(album.ada.peer.store.setShownFormats(["jpeg", "png", "webp", "heic"]));
  return {
    ...album,
    async join(...args: Parameters<OriginalsAlbum["join"]>) {
      const phone = await album.join(...args);
      await ok(phone.peer.store.setShownFormats(["jpeg", "png", "webp"]));
      return phone;
    },
  };
}

async function open(phone: Phone): Promise<{ type?: string; body: Buffer }> {
  const { url } = await untilPhoto(phone, { name: NAME });
  const { headers, body } = await load(phone, url);
  return { type: headers["Content-Type"], body };
}

function driveKeyOf(phone: Phone): string {
  const saved = readFileSync(joinPath(phone.peer.storageDir, "justus.json"), "utf8");
  const { folders } = JSON.parse(saved) as { folders: { id: string; driveKey: string }[] };
  return folders.find(({ id }) => id === phone.folderId)?.driveKey ?? "";
}

/** A drive of the album, as this phone has it. */
async function driveOn(phone: Phone, options: { owner: Phone }) {
  const driveKey = driveKeyOf(options.owner);
  const albumKey = phone.peer.albumKeyOf(driveKey);
  const [failed, drive] = await phone.peer.drives.open(driveKey, { timeoutMs: 5_000, albumKey });
  if (failed) throw failed;
  return drive;
}

async function listed(phone: Phone, options: { owner: Phone; folder: string }): Promise<string[]> {
  const drive = await driveOn(phone, options);
  const paths: string[] = [];
  for await (const { path } of drive.list(options.folder)) paths.push(path);
  return paths;
}

it("gives a Member and a Viewer the original, and each makes a JPEG for its own screen only", async () => {
  const convert = { Ben: converter(), Cem: converter() };
  const { ada, join } = await newAlbum({
    phones: { Ben: { convert: convert.Ben }, Cem: { convert: convert.Cem } },
  });
  const ben = await join("Ben");
  const cem = await join("Cem", { role: "reader" });
  const { photo } = await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });

  expect([await open(ben), await open(cem)]).toEqual([AS_JPEG, AS_JPEG]);
  expect([convert.Ben.mock.calls.length, convert.Cem.mock.calls.length]).toEqual([1, 1]);
  for (const phone of [ben, cem]) {
    await untilPhoto(phone, { name: NAME, isReady: ({ holders }) => holders?.here === true });
    const drive = await driveOn(phone, { owner: ada });
    const bytes = await drive.readBytes(`/photos/${photo.id}.heic`);
    expect(Buffer.from(bytes ?? [])).toEqual(Buffer.from(HEIC_PHOTO));
    expect(await listed(phone, { owner: ada, folder: "/made" })).toEqual([]);
  }
}, 60_000);

it("keeps the JPEG while other photos come, and deletes it with its photo", async () => {
  const convert = converter();
  const { ada, join } = await newAlbum({ phones: { Ben: { convert } } });
  const ben = await join("Ben");
  const { photo } = await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
  await open(ben);
  await addTo(ada, { name: "cake.jpg", bytes: DULL_JPEG });
  await untilPhoto(ben, { name: "cake.jpg" });
  // The pass that looks for deleted photos runs after the change of the drive.
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  expect(await open(ben)).toEqual(AS_JPEG);
  expect(convert).toHaveBeenCalledTimes(1);

  await ok(ada.peer.store.remove(photo.id, ada.folderId));
  await eventually(
    () => Promise.resolve(readdirSync(joinPath(ben.peer.storageDir, "cache", "converting"))),
    (files) => files.length === 0,
    "the JPEG gone from Ben's phone",
  );
}, 60_000);

it("says that this phone cannot show it, with the original here, when nothing converts it", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
  await open(ben).catch(() => {});
  const photo = await untilPhoto(ben, {
    name: NAME,
    isReady: ({ holders }) => holders?.here === true,
  });
  expect(photo.originalState).toBe("cannotShow");
}, 60_000);

it("says so too after its space was cleared, as opening it does not fetch it again", async () => {
  const { ada, join } = await newAlbum();
  const ben = await join("Ben");
  const { photo } = await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
  await open(ben).catch(() => {});
  await untilPhoto(ben, { name: NAME, isReady: ({ holders }) => holders?.here === true });
  await eventually(
    () => ok(ben.peer.store.clearSpace({ folderId: ben.folderId, ids: [photo.id] })),
    (result) => result.cleared === 1,
    "Ben's copy cleared",
    30_000,
  );
  const cleared = await untilPhoto(ben, {
    name: NAME,
    isReady: ({ holders }) => holders?.here === false,
  });
  expect(cleared.originalState).toBe("cannotShow");
}, 90_000);

it("downloads the original with Download all, and leaves it cleared after Clear space", async () => {
  const convert = converter();
  const { ada, join } = await newAlbum({ phones: { Ben: { convert } } });
  const ben = await join("Ben");
  await ok(ben.peer.store.setNetwork({ mobileData: false }));
  await ok(ben.peer.store.setKeepAll({ folderId: ben.folderId, isOn: true, mobileData: false }));
  const { photo } = await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
  await untilPhoto(ben, { name: NAME, isReady: ({ holders }) => holders?.here === true });
  expect(convert).not.toHaveBeenCalled();

  await eventually(
    () => ok(ben.peer.store.clearSpace({ folderId: ben.folderId, ids: [photo.id] })),
    (result) => result.cleared === 1,
    "Ben's copy cleared",
    30_000,
  );
  await untilPhoto(ben, {
    name: NAME,
    isReady: ({ originalState }) => originalState === "cleared",
  });
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const drive = await driveOn(ben, { owner: ada });
  expect(await drive.has(`/photos/${photo.id}.heic`)).toBe(false);
}, 90_000);

it("starts with what test builds left for other phones, and deletes it", async () => {
  const album = await newAlbum();
  const { ada } = album;
  const { photo } = await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
  const path = `/made/${photo.id}/1.jpg`;
  const own = await driveOn(ada, { owner: ada });
  await own.put(path, Buffer.from(DULL_JPEG), { metadata: { v: 1, of: own.discoveryKey } });
  await ada.peer.stop();
  const lists = ["converted.json", "convert-refusals.json"].map((name) =>
    joinPath(ada.peer.storageDir, name),
  );
  for (const list of lists) writeFileSync(list, '[{"photo":"a/b/c"}]');

  const back = await album.restart(ada);
  await untilPhoto(back, { name: NAME, isReady: ({ holders }) => holders?.here === true });
  expect(lists.map((list) => existsSync(list))).toEqual([false, false]);
  await eventually(
    () => listed(back, { owner: back, folder: "/made" }),
    (left) => left.length === 0,
    "the old JPEG gone",
  );
}, 60_000);

it("deletes what a Member's phone fetched of them from the Admin's drive", async () => {
  const album = await newAlbum();
  const { ada } = album;
  const ben = await album.join("Ben");
  const { photo } = await addTo(ada, { name: NAME, bytes: HEIC_PHOTO });
  await untilPhoto(ben, { name: NAME });
  await untilPhoto(ada, { name: NAME });
  const path = `/made/${photo.id}/1.jpg`;
  const own = await driveOn(ada, { owner: ada });
  await own.put(path, Buffer.from(DULL_JPEG));
  const fetched = await driveOn(ben, { owner: ada });
  await eventually(
    () => fetched.download(path, { timeoutMs: 5_000 }),
    (found) => found === "here",
    "the JPEG on Ben's phone",
  );
  await ben.peer.stop();

  const back = await album.restart(ben);
  await untilPhoto(back, { name: NAME });
  const again = await driveOn(back, { owner: ada });
  await eventually(
    () => again.has(path),
    (isHere) => !isHere,
    "the old JPEG gone from Ben's phone",
  );
}, 60_000);
