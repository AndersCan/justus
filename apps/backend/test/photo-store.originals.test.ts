/** What an Originals album takes and refuses, on one phone. */
import { join } from "node:path";
import { ErrorCode } from "@ekrooh/bare/core";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { gridPicture, photoOf } from "./originals-files.ts";
import { jpeg, png } from "../../../packages/core/src/photos/inspect/testing-photo.ts";
import { fakeStoreDeps, joinAsMember, restarted } from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { albumKeyIn } from "./p2p-scenarios.ts";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import { markHeld } from "../src/photos/holders.ts";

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

it("takes a photo shared from another app out of its share, as it was shared", async () => {
  const phone = await start(fakeStoreDeps());
  const folderId = await newAlbum(phone, "originals");
  const bytes = photoOf(1, 1);
  const staged = stage(phone, { bytes, folder: "shared-in/batch-1" });
  const items = [{ file: "beach.heic", thumb: "beach-thumb.jpg" }];
  phone.deps.fs.writeFileSync(
    join(staged.path, "../batch.json"),
    JSON.stringify({ version: 1, items }),
  );
  const [error, added] = await phone.store.addOriginal({ ...staged, folderId });
  expect(error).toBeNull();
  expect(added?.photo.original).toMatchObject({ format: "jpeg", bytes: bytes.length });
  expect(phone.deps.fs.existsSync(staged.path)).toBe(false);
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

/** The album's drive as the phone's own store has it open. */
async function albumDrive({ fs, storageDir, drives }: Phone["deps"], shareKey: string) {
  const saved = String(fs.readFileSync(join(storageDir, "justus.json"), "utf8"));
  const albumKey = albumKeyIn(saved, { driveKey: shareKey });
  const [failed, drive] = await drives.open(shareKey, { timeoutMs: 1_000, albumKey });
  if (failed) throw failed;
  return drive;
}

/** Ben's phone in an album of Ada's whose `/folder.json` holds `text`. */
async function inAlbumThatSays(text: string) {
  const hub = createFakeHub();
  const [ada, ben] = await Promise.all(
    ["Ada", "Ben"].map((deviceName) => {
      const node = addFakeNode(hub);
      setFakeNodeConnected({ hub, node, connected: true });
      return start(fakeStoreDeps({ hub, node, deviceName }));
    }),
  );
  if (!ada || !ben) throw new Error("two phones start");
  const [failed, made] = await ada.store.createFolder("Trip");
  if (failed) throw failed;
  const { id, shareKey } = made.folder;
  const drive = await albumDrive(ada.deps, shareKey);
  await drive.put("/folder.json", Buffer.from(text));
  await joinAsMember(ada.store, id, ben.store, shareKey);
  const { folders } = await ben.store.folders();
  return { ...ben, folderId: folders[0]?.id ?? "", ada: { ...ada, folderId: id }, shareKey };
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

it.each([
  { text: '{"name":"Trip"}', isFetched: true },
  { text: '{"name":"Trip","kind":"later"}', isFetched: false },
  { text: "{", isFetched: false },
])("fetches grid pictures ahead: $isFetched, for the album file $text", async (row) => {
  const { store, deps, ada, shareKey } = await inAlbumThatSays(row.text);
  const drive = await albumDrive(deps, shareKey);
  const download = vi.spyOn(drive, "download");

  const { thumb } = stage(ada, { bytes: photoOf(1, 1), folder: "picked" });
  const copy = join(ada.deps.cacheDir, "picked", "copy.jpg");
  ada.deps.fs.writeFileSync(copy, photoOf(1, 1));
  const [refused, added] = await ada.store.add(copy, "Beach.jpg", ada.folderId, { thumb });
  if (refused) throw refused;
  await vi.waitFor(async () => expect(await store.list({ all: true })).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 500));
  const fetched = download.mock.calls.map(([path]: string[]) => path);
  expect(fetched.includes(`/thumbs/${added.id}.jpg`)).toBe(row.isFetched);
});

it("Download all fetches no file that is longer or shorter than its record says", async () => {
  const { store, deps, ada, folderId, shareKey } = await inAlbumThatSays(
    '{"name":"Trip","kind":"originals"}',
  );
  const drive = await albumDrive(deps, shareKey);
  const asked = vi.spyOn(drive, "readRange");
  const bytes = photoOf(1, 1);
  const adas = await albumDrive(ada.deps, shareKey);
  // Ada's own app takes back a note it cannot stand by; another app need not.
  const { del } = adas;
  vi.spyOn(adas, "del").mockImplementation(async (path: string) => {
    if (!path.startsWith("/held/")) await del(path);
  });
  for (const [id, size] of [
    ["good", bytes.length],
    ["false", 10],
  ] as const) {
    const original = { v: 1, format: "jpeg", bytes: size, width: 4, height: 3, hdr: "no" };
    const metadata = {
      addedAt: 5,
      name: id,
      mime: "image/jpeg",
      sha256: "ab".repeat(32),
      original,
    };
    await adas.put(`/photos/${id}.jpg`, bytes, { metadata });
    await markHeld(adas, id);
  }

  await ada.store.list({ all: true });
  await store.setShownFormats(["jpeg"]);
  await store.setNetwork({ mobileData: false });
  await vi.waitFor(async () => expect(await store.list({ all: true })).toHaveLength(2));
  await store.setKeepAll({ folderId, isOn: true, mobileData: false });
  const fetched = () => asked.mock.calls.map(([path]: string[]) => path);
  await vi.waitFor(async () => {
    const listed = await store.list({ all: true });
    const said = listed.find(({ id }) => id === "false")?.holders;
    expect(said?.others).toHaveLength(1);
    expect(fetched()).toContain("/photos/good.jpg");
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(fetched()).not.toContain("/photos/false.jpg");
});

const VIDEO = { codec: "h264", durationMs: 1000, width: 640, height: 480, quality: "default" };
const HUGE = { width: 12_000, height: 12_000 };
const GRID = jpeg({ width: 640, height: 480 });
const COPIES = '{"name":"Trip"}';
const ORIGINALS = '{"name":"Trip","kind":"originals"}';

interface FromAdaOptions {
  album: string;
  extension: string;
  full: Uint8Array;
  /** Left out: the photo has no grid picture. */
  grid?: Uint8Array;
  more?: object;
}

/** What Ben's phone answers for the one photo Ada's app wrote, whatever that app is. */
async function fromAda(options: FromAdaOptions) {
  const { album, extension, full, grid, more } = options;
  const { store, deps, ada, shareKey, folderId } = await inAlbumThatSays(album);
  const adas = await albumDrive(ada.deps, shareKey);
  if (grid) await adas.put("/thumbs/one.jpg", Buffer.from(grid));
  const facts = { addedAt: 5, name: "one", mime: "image/jpeg", sha256: "ab".repeat(32) };
  const metadata = { ...facts, ...(grid ? { thumb: true } : {}), ...more };
  await adas.put(`/photos/one.${extension}`, Buffer.from(full), { metadata });
  await ada.store.list({ all: true });
  await vi.waitFor(async () => expect(await store.list({ all: true })).toHaveLength(1));
  const [photo] = await store.list({ all: true });
  const server = deps.server as unknown as {
    getForTest(path: string): Promise<{ status: number; body: Buffer }>;
  };
  async function statusOf(url = ""): Promise<number> {
    const { pathname, search } = new URL(url);
    return (await server.getForTest(`${pathname}${search}`)).status;
  }
  function cachedPath(url = ""): string {
    return join(deps.cacheDir, "photos", folderId, url.slice(url.lastIndexOf("/") + 1));
  }
  return { deps, photo, statusOf, cachedPath };
}

it.each([
  { what: "a photo", album: COPIES, extension: "jpg", more: {} },
  { what: "a video", album: COPIES, extension: "mp4", more: { video: VIDEO } },
  {
    what: "a video in an Originals album",
    album: ORIGINALS,
    extension: "mp4",
    more: { video: VIDEO },
  },
])("serves no huge grid picture of $what from another person", async (row) => {
  const { photo, statusOf } = await fromAda({ ...row, full: GRID, grid: png(HUGE) });
  expect(await statusOf(photo?.thumbUrl)).toBe(502);
});

it.each([
  { what: "with a grid picture", grid: GRID, full: jpeg({ width: 5_000, height: 5_000 }) },
  { what: "without one", grid: undefined, full: png(HUGE) },
])("serves no huge full photo $what from another person", async ({ grid, full }) => {
  const { photo, statusOf } = await fromAda({ album: COPIES, extension: "jpg", full, grid });
  expect(await statusOf(photo?.url)).toBe(502);
});

it.each([
  { what: "the largest copies", grid: GRID, full: jpeg({ width: 2_560, height: 2_560 }) },
  { what: "a camera's own file", grid: undefined, full: jpeg({ width: 8_192, height: 6_144 }) },
])("serves $what that earlier versions shared", async ({ grid, full }) => {
  const { photo, statusOf } = await fromAda({ album: COPIES, extension: "jpg", full, grid });
  expect(await statusOf(photo?.url)).toBe(200);
  expect(await statusOf(photo?.thumbUrl ?? photo?.url)).toBe(200);
});

it.each([
  { what: "a phone's own JPEG", full: jpeg({ width: 4_624, height: 3_468 }), inGrid: 200 },
  { what: "a larger JPEG", full: jpeg({ width: 8_192, height: 6_144 }), inGrid: 502 },
  { what: "a PNG", full: png({ width: 8_000, height: 8_000 }), inGrid: 502 },
])("answers $inGrid in the grid for $what without a grid picture, and opens it", async (row) => {
  const { photo, statusOf } = await fromAda({ album: COPIES, extension: "jpg", full: row.full });
  expect(photo?.thumbUrl).toBeUndefined();
  expect(await statusOf(`${photo?.url}?for=grid`)).toBe(row.inGrid);
  expect(await statusOf(photo?.url)).toBe(200);
});

it("serves no huge picture that is in the cache already, and copies it only once", async () => {
  const shared = { album: COPIES, extension: "jpg", full: GRID, grid: GRID };
  const { deps, photo, statusOf, cachedPath } = await fromAda(shared);
  expect(await statusOf(photo?.thumbUrl)).toBe(200);
  const cached = cachedPath(photo?.thumbUrl);
  expect(deps.fs.existsSync(cached)).toBe(true);
  deps.fs.writeFileSync(cached, Buffer.from(png(HUGE)));
  expect(await statusOf(photo?.thumbUrl)).toBe(502);
  expect(await statusOf(photo?.thumbUrl)).toBe(502);
  expect(deps.fs.existsSync(cached)).toBe(false);
});
