/** What an Originals album takes and refuses, on one phone. */
import { join } from "node:path";
import { ErrorCode } from "@ekrooh/bare/core";
import { afterEach, expect, it } from "vite-plus/test";
import { gridPicture, photoOf } from "./originals-files.ts";
import { fakeStoreDeps, joinAsMember, restarted } from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { albumKeyIn } from "./p2p-scenarios.ts";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";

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

async function newAlbum({ store }: Phone, kind?: "originals"): Promise<string> {
  const [error, made] = await store.createFolder("Trip", { kind });
  if (error) throw error;
  return made.folder.id;
}

interface StageOptions {
  bytes: Uint8Array;
  folder?: string;
}

/** Puts a file and its grid picture in a folder of the cache. */
function stage({ deps }: Phone, options: StageOptions) {
  const folder = join(deps.cacheDir, options.folder ?? "imports/originals");
  deps.fs.mkdirSync(folder, { recursive: true });
  const path = join(folder, "beach.heic");
  const thumb = join(folder, "beach-thumb.jpg");
  deps.fs.writeFileSync(path, options.bytes);
  deps.fs.writeFileSync(thumb, gridPicture());
  return { path, thumb, name: "Beach.HEIC" };
}

it("keeps a photo as it was picked, under the type its bytes say, also after a restart", async () => {
  const phone = await start(fakeStoreDeps());
  const folderId = await newAlbum(phone, "originals");
  const staged = stage(phone, { bytes: photoOf(1, 1) });
  const [error, added] = await phone.store.addOriginal({ ...staged, folderId });
  expect(error).toBeNull();
  expect(added?.photo).toMatchObject({ name: "Beach.HEIC", mime: "image/jpeg", folderId });
  expect(phone.deps.fs.existsSync(staged.path)).toBe(false);

  await phone.store.close();
  const again = await start(restarted(phone.deps));
  const [photo] = await again.store.list({ all: true });
  expect(photo).toMatchObject({ original: { format: "jpeg" }, holders: { here: true } });
  expect(photo?.originalState).toBeUndefined();
});

it("refuses with a fixed code and keeps the staged file for another try", async () => {
  const phone = await start(fakeStoreDeps());
  const folderId = await newAlbum(phone, "originals");
  const good = photoOf(1, 1);
  const cases = [
    { bytes: good.subarray(0, 200), code: PhotoError.ORIGINAL_NOT_A_PHOTO },
    { bytes: good, folder: "picked", code: PhotoError.FORBIDDEN },
  ];
  for (const { code, ...file } of cases) {
    const staged = stage(phone, file);
    const [error] = await phone.store.addOriginal({ ...staged, folderId });
    expect(error?.code).toBe(code);
    expect(phone.deps.fs.existsSync(staged.path)).toBe(true);
  }
  expect(await phone.store.list({ all: true })).toEqual([]);
});

it("refuses a photo when the phone is full", async () => {
  const deps = fakeStoreDeps();
  const phone = await start(deps);
  const folderId = await newAlbum(phone, "originals");
  deps.fs.statfsSync = () => ({ bavail: 1, bsize: 1 });
  const staged = stage(phone, { bytes: photoOf(1, 1) });
  const [error] = await phone.store.addOriginal({ ...staged, folderId });
  expect(error?.code).toBe(PhotoError.ORIGINAL_NO_SPACE);
});

it("puts no original into an album of smaller copies, nor into one that is not on this phone", async () => {
  const phone = await start(fakeStoreDeps());
  const folderId = await newAlbum(phone);
  const staged = stage(phone, { bytes: photoOf(1, 1) });
  const [wrongAlbum] = await phone.store.addOriginal({ ...staged, folderId });
  expect(wrongAlbum?.code).toBe(PhotoError.FORBIDDEN);
  const [noAlbum] = await phone.store.addOriginal({ ...staged, folderId: "elsewhere" });
  expect(noAlbum?.code).toBe(PhotoError.FOLDER_NOT_FOUND);
});

/** Ben's phone in an album of Ada's whose `/folder.json` holds `text`. */
async function inAlbumThatSays(text: string): Promise<Phone & { folderId: string }> {
  const hub = createFakeHub();
  const [ada, ben] = await Promise.all(
    ["Ada", "Ben"].map((deviceName) => {
      const node = addFakeNode(hub);
      setFakeNodeConnected({ hub, node, connected: true });
      return start(fakeStoreDeps({ hub, node, deviceName, videoSwitch: "on" }));
    }),
  );
  if (!ada || !ben) throw new Error("two phones start");
  const [failed, made] = await ada.store.createFolder("Trip");
  if (failed) throw failed;
  const { id, shareKey } = made.folder;
  const saved = ada.deps.fs.readFileSync(join(ada.deps.storageDir, "justus.json"), "utf8");
  const albumKey = albumKeyIn(String(saved), { driveKey: shareKey });
  const [closed, drive] = await ada.deps.drives.open(shareKey, { timeoutMs: 1_000, albumKey });
  if (closed) throw closed;
  await drive.put("/folder.json", Buffer.from(text));
  await joinAsMember(ada.store, id, ben.store, shareKey);
  const { folders } = await ben.store.folders();
  return { ...ben, folderId: folders[0]?.id ?? "" };
}

it.each([
  { text: '{"name":"Trip","kind":"later"}', kind: "newer", code: PhotoError.UPDATE_REQUIRED },
  { text: "{", kind: "unread", code: ErrorCode.PLUGIN_ERROR },
])("adds nothing to an album whose kind is $kind", async ({ text, kind, code }) => {
  const phone = await inAlbumThatSays(text);
  const { folderId, store } = phone;
  const { folders } = await store.folders();
  expect(folders[0]?.kind).toBe(kind);

  const staged = stage(phone, { bytes: photoOf(1, 1) });
  const copy = stage(phone, { bytes: photoOf(1, 1), folder: "picked" });
  const video = { path: copy.path, poster: copy.thumb, quality: "default" as const, folderId };
  const source = { name: "film.mp4", sha256: "ab".repeat(32), size: 9_000 };
  const answers = [
    await store.addOriginal({ ...staged, folderId }),
    await store.add(copy.path, "Beach.jpg", folderId),
    await store.addVideo({ ...video, source }),
  ];
  expect(answers.map(([error]) => error?.code)).toEqual([code, code, code]);
});
