/** Everybody in an Originals album can send its photos on, byte for byte, also those somebody else added. */
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { gridPicture, photoOf } from "./originals-files.ts";
import { fileOfBrands, gifFile, tiffFile } from "./other-photos.ts";
import { heic, photoItem } from "../../../packages/core/src/photos/inspect/testing-heic.ts";
import { png } from "../../../packages/core/src/photos/inspect/testing-photo.ts";
import { type FakeStoreDeps, fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { albumKeyIn } from "./p2p-scenarios.ts";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import { createPhotosPlugin } from "../src/photos-plugin.ts";
import type { ListOptions, RangeStream } from "../src/ports/drive-store.ts";

const MB = 1024 * 1024;
const SPARE = 64 * MB;
const DOWNLOADS = "/home/ada/Downloads";
const JPEG = photoOf(200, 1);
const HEIC = Buffer.from(heic({ items: [photoItem(1, { width: 400, height: 300 })] }));
const UNKNOWN = Buffer.from("a format of later");

const stores: PhotoStore[] = [];
afterEach(async () => {
  await Promise.all(stores.splice(0).map((store) => store.close()));
});

interface Phone {
  deps: FakeStoreDeps;
  store: PhotoStore;
  folderId: string;
  /** This phone's own drive in the album. */
  key: string;
}

interface SceneOptions {
  role?: "member" | "reader";
  kind?: "originals";
  /** What else Ada's phone gets. */
  ada?: Partial<FakeStoreDeps>;
  ben?: Partial<FakeStoreDeps>;
}

/** An album of Ada's with Ben in it. */
async function scene(options: SceneOptions = {}) {
  const { role = "member", kind = "originals" } = options;
  const hub = createFakeHub();
  async function start(deviceName: string, more: Partial<FakeStoreDeps> = {}) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const deps = fakeStoreDeps({ hub, node, deviceName, ...more });
    const store = createPhotoStore(deps);
    stores.push(store);
    await store.ready();
    return { deps, store };
  }
  const ada = await start("Ada", options.ada);
  const ben = await start("Ben", options.ben);
  const [failed, made] = await ada.store.createFolder("Trip", { kind });
  if (failed) throw failed;
  const { id, shareKey, driveKey, invite } = made.folder;
  const { identityDrive: owner } = ada.store.debugState() as { identityDrive: string };
  const [refused] = await ben.store.ask({ code: invite?.code ?? "", owner });
  if (refused) throw refused;
  const asker = await vi.waitFor(async () => {
    const [request] = (await ada.store.requests()).requests;
    if (!request) throw new Error("no request yet");
    return request.requesterKey;
  });
  await ada.store.respond(id, asker, true, role);
  const joined = await vi.waitFor(
    async () => {
      const album = (await ben.store.folders()).folders.find((each) => each.shareKey === shareKey);
      if (album?.role !== role || album.kind !== kind) throw new Error("not in the album yet");
      return album;
    },
    { timeout: 5_000 },
  );
  /** A drive as one phone has it open. */
  async function driveOn({ deps }: { deps: FakeStoreDeps }, key: string) {
    const saved = String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
    const albumKey = albumKeyIn(saved, { driveKey: shareKey });
    const [unopened, drive] = await deps.drives.open(key, { timeoutMs: 1_000, albumKey });
    if (unopened) throw unopened;
    return drive;
  }
  return {
    hub,
    driveOn,
    ada: { ...ada, folderId: id, key: driveKey ?? shareKey } satisfies Phone,
    ben: { ...ben, folderId: joined.id, key: joined.driveKey ?? "" } satisfies Phone,
  };
}

type Scene = Awaited<ReturnType<typeof scene>>;

interface PutOptions {
  by?: "ada" | "ben";
  id?: string;
  ext?: string;
  bytes?: Uint8Array;
  format?: string;
  /** What the record says of the size, when not the truth. */
  size?: number;
  metadata?: object;
}

/** Writes a photo as another app than ours could, and waits until both phones list it. */
async function put(from: Scene, options: PutOptions = {}) {
  const { by = "ada", id = "beach", ext = ".jpg", bytes = JPEG, format = "jpeg" } = options;
  const adder = from[by];
  const facts = format === "other" ? { hdr: "unknown" } : { width: 400, height: 300, hdr: "no" };
  const original = { v: 1, format, bytes: options.size ?? bytes.length, ...facts };
  const drive = await from.driveOn(adder, adder.key);
  const path = `/photos/${id}${ext}`;
  await drive.put(path, Buffer.from(bytes), {
    metadata: {
      addedAt: 5,
      name: "Beach",
      mime: "image/jpeg",
      takenAt: "2024-07-01T12:00:00",
      original,
      ...options.metadata,
    },
  });
  for (const { store } of [from.ada, from.ben]) {
    await vi.waitFor(async () => {
      const listed = await store.list({ all: true });
      expect(listed.map((photo) => `${photo.member.key}:${photo.id}`)).toContain(
        `${adder.key}:${id}`,
      );
    });
  }
  return { id, path, memberKey: adder.key };
}

interface OutOptions {
  id: string;
  memberKey?: string;
  batch?: string;
}

function copyOut({ store, folderId }: Phone, options: OutOptions) {
  const { id, memberKey, batch = "one" } = options;
  return store.copyOut(id, { folderId, batch, memberKey });
}

function filesOf({ deps }: Phone, batch = "one"): string[] {
  const folder = join(deps.cacheDir, "shared-out", batch);
  return deps.fs.existsSync(folder) ? deps.fs.readdirSync(folder).map(String) : [];
}

function bytesOf({ deps }: Phone, name = ""): Buffer {
  return Buffer.from(deps.fs.readFileSync(join(deps.cacheDir, "shared-out", "one", name)));
}

/** Takes the bytes off Ben's phone; Ada's still has them. */
async function letGo({ ben, driveOn }: Scene, photo: { memberKey: string; path: string }) {
  const drive = await driveOn(ben, photo.memberKey);
  expect(await drive.clearWhenIdle(photo.path, { timeoutMs: 1_000 })).toBe("cleared");
  expect(await drive.has(photo.path)).toBe(false);
  return drive;
}

it.each([
  { what: "a JPEG", bytes: JPEG, format: "jpeg", ending: "jpg" },
  { what: "a HEIC", bytes: HEIC, format: "heic", ending: "heic" },
  { what: "a format nobody knows", bytes: UNKNOWN, format: "other", ending: "bin" },
  { what: "a GIF", bytes: gifFile(), format: "other", ending: "gif" },
  { what: "an AVIF", bytes: fileOfBrands({ main: "avif" }), format: "other", ending: "avif" },
  { what: "a DNG", bytes: tiffFile({ tags: [50_706] }), format: "other", ending: "dng" },
  { what: "another raw photo", bytes: tiffFile({ tags: [256] }), format: "other", ending: "bin" },
  { what: "a format an older version did not know", bytes: HEIC, format: "other", ending: "heic" },
])("gives $what of somebody else to who can only look, as .$ending", async (row) => {
  const all = await scene({ role: "reader" });
  // The path and the type that the adder wrote say something else.
  const lie = { ext: ".exe", metadata: { mime: "text/html" } };
  const photo = await put(all, { ...row, ...lie });
  const [error, file] = await copyOut(all.ben, photo);
  expect(error).toBeNull();
  expect(file?.name).toMatch(
    new RegExp(`^justus-2024-07-01-120000-[a-z0-9]+\\.${row.ending}$`, "u"),
  );
  expect(filesOf(all.ben)).toEqual([file?.name]);
  expect(bytesOf(all.ben, file?.name).equals(row.bytes)).toBe(true);
});

it("gives an own original without a key, with the place it was taken still in it", async () => {
  const { ada } = await scene();
  const staging = join(ada.deps.cacheDir, "imports/originals");
  ada.deps.fs.mkdirSync(staging, { recursive: true });
  const [path, thumb] = [join(staging, "beach.jpg"), join(staging, "thumb.jpg")];
  ada.deps.fs.writeFileSync(path, JPEG);
  ada.deps.fs.writeFileSync(thumb, gridPicture());
  const args = { path, thumb, name: "Beach.jpg", folderId: ada.folderId };
  const [failed, added] = await ada.store.addOriginal(args);
  if (failed) throw failed;
  const [error, file] = await copyOut(ada, { id: added.photo.id });
  expect(error).toBeNull();
  expect(bytesOf(ada, file?.name).equals(JPEG)).toBe(true);
});

it("gives a photo that is too big to be drawn", async () => {
  const all = await scene();
  const bytes = Buffer.from(png({ width: 12_000, height: 12_000 }));
  const [error, file] = await copyOut(all.ben, await put(all, { bytes, format: "png" }));
  expect([error, file?.name.endsWith(".png")]).toEqual([null, true]);
});

it("keeps two photos apart that have the same id", async () => {
  const all = await scene();
  const hers = await put(all, { bytes: JPEG });
  const his = await put(all, { by: "ben", bytes: photoOf(100, 2) });
  expect(his.id).toBe(hers.id);
  const [, first] = await copyOut(all.ben, hers);
  const [, second] = await copyOut(all.ben, his);
  expect(filesOf(all.ben).toSorted()).toEqual([first?.name, second?.name].toSorted());
  expect(bytesOf(all.ben, first?.name).equals(JPEG)).toBe(true);
  expect(bytesOf(all.ben, second?.name).equals(photoOf(100, 2))).toBe(true);
  // Without a key it is the own one, never the other.
  const [, own] = await copyOut(all.ben, { id: his.id });
  expect(own?.name).toBe(second?.name);
});

it("fetches a photo that is not on this phone", async () => {
  const all = await scene();
  const photo = await put(all);
  const drive = await letGo(all, photo);
  const [error, file] = await copyOut(all.ben, photo);
  expect(error).toBeNull();
  expect(bytesOf(all.ben, file?.name).equals(JPEG)).toBe(true);
  expect(await drive.has(photo.path)).toBe(true);
});

it("says at once that nobody who has the photo can be reached, and the next one still goes", async () => {
  const all = await scene();
  const photo = await put(all);
  const own = await put(all, { by: "ben", id: "lake" });
  await letGo(all, photo);
  setFakeNodeConnected({ hub: all.hub, node: all.ada.deps.node, connected: false });
  const started = Date.now();
  const [error] = await copyOut(all.ben, photo);
  expect(error?.code).toBe(PhotoError.ORIGINAL_NOT_HERE);
  expect(Date.now() - started).toBeLessThan(2_000);
  expect(filesOf(all.ben)).toEqual([]);
  expect((await copyOut(all.ben, own))[0]).toBeNull();
});

it("says so when the photo stops arriving, and leaves no half file", async () => {
  const all = await scene();
  const photo = await put(all);
  const drive = await all.driveOn(all.ben, photo.memberKey);
  async function* pieces() {
    yield JPEG.subarray(0, 1_000);
    throw Object.assign(new Error("no answer"), { code: "REQUEST_TIMEOUT" });
  }
  const stream = Readable.from(pieces()) as unknown as RangeStream;
  const size = JPEG.length;
  vi.spyOn(drive, "readRange").mockResolvedValue({
    kind: "open",
    size,
    metadata: {},
    start: 0,
    end: size - 1,
    stream,
  } as never);
  const [error] = await copyOut(all.ben, photo);
  expect(error?.code).toBe(PhotoError.ORIGINAL_NOT_HERE);
  expect(filesOf(all.ben)).toEqual([]);
});

it.each([
  { what: "damaged", bytes: JPEG.subarray(0, 200) },
  { what: "shorter than its record says", bytes: JPEG, size: JPEG.length + 1 },
  { what: "longer than its record says", bytes: JPEG, size: 1_000 },
  { what: "of another kind than its record says", bytes: HEIC },
  { what: "no photo at all", bytes: Buffer.from("#!/bin/sh") },
])("refuses a photo that is $what, and leaves nothing", async ({ bytes, size }) => {
  const all = await scene();
  const [error] = await copyOut(all.ben, await put(all, { bytes, size }));
  expect(error?.code).toBe(PhotoError.ORIGINAL_DAMAGED);
  expect(filesOf(all.ben)).toEqual([]);
});

it("finds no photo of somebody blocked", async () => {
  const blocked = new Set<string>();
  const all = await scene({ ada: { isBlocked: (identity) => blocked.has(identity) } });
  const photo = await put(all, { by: "ben" });
  blocked.add((all.ben.store.debugState() as { identityDrive: string }).identityDrive);
  const [error] = await copyOut(all.ada, photo);
  expect(error?.code).toBe(PhotoError.NOT_FOUND);
});

it("finds no photo that was deleted, by its owner or by the Admin", async () => {
  const all = await scene();
  const photo = await put(all);
  const his = await put(all, { by: "ben", id: "lake", metadata: { thumb: true } });
  for (const { id } of [photo, his]) expect((await all.ada.store.remove(id))[0]).toBeNull();
  await vi.waitFor(async () => expect(await all.ben.store.list({ all: true })).toEqual([]));
  for (const each of [photo, his]) {
    const [error] = await copyOut(all.ben, each);
    expect(error?.code).toBe(PhotoError.NOT_FOUND);
  }
});

/** Counts how often a phone lists the photos of these drives from now on. */
async function countListings({ driveOn, ben }: Scene, keys: string[]) {
  const listings: string[] = [];
  for (const key of keys) {
    const drive = await driveOn(ben, key);
    const list = drive.list.bind(drive);
    vi.spyOn(drive, "list").mockImplementation((dir: string, options?: ListOptions) => {
      if (dir === "/photos") listings.push(key);
      return list(dir, options);
    });
  }
  return listings;
}

it("lists the album once for a share of fifty photos, and again for the next share", async () => {
  const all = await scene();
  const photos = [];
  for (let index = 0; index < 50; index += 1) {
    photos.push(await put(all, { id: `p${index}`, by: index % 2 ? "ada" : "ben" }));
  }
  const listings = await countListings(all, [all.ada.key, all.ben.key]);
  for (const photo of photos) expect((await copyOut(all.ben, photo))[0]).toBeNull();
  expect(filesOf(all.ben)).toHaveLength(50);
  expect(listings.toSorted()).toEqual([all.ada.key, all.ben.key].toSorted());
  expect((await copyOut(all.ben, { ...photos[0], id: "p0", batch: "two" }))[0]).toBeNull();
  expect(listings).toHaveLength(4);
});

it.each(["its owner", "the Admin"])(
  "gives no photo that %s deleted after another photo of the share",
  async (who) => {
    const all = await scene();
    const first = await put(all);
    const by = who === "the Admin" ? "ben" : "ada";
    const second = await put(all, { by, id: "lake", metadata: { thumb: true } });
    expect((await copyOut(all.ben, first))[0]).toBeNull();
    expect((await all.ada.store.remove(second.id))[0]).toBeNull();
    const [error] = await copyOut(all.ben, second);
    expect(error?.code).toBe(PhotoError.NOT_FOUND);
    expect(filesOf(all.ben)).toHaveLength(1);
  },
);

it("gives no photo that somebody who is not the Admin deleted after another one of the share", async () => {
  const all = await scene();
  const [first, second] = [await put(all), await put(all, { by: "ben", id: "lake" })];
  expect((await copyOut(all.ada, first))[0]).toBeNull();
  expect((await all.ben.store.remove(second.id))[0]).toBeNull();
  const [error] = await copyOut(all.ada, second);
  expect(error?.code).toBe(PhotoError.NOT_FOUND);
});

it("gives no photo of somebody who was blocked after another photo of the share", async () => {
  const blocked = new Set<string>();
  const all = await scene({ ada: { isBlocked: (identity) => blocked.has(identity) } });
  const own = await put(all);
  const [first, second] = [
    await put(all, { by: "ben" }),
    await put(all, { by: "ben", id: "lake" }),
  ];
  expect((await copyOut(all.ada, first))[0]).toBeNull();
  blocked.add((all.ben.store.debugState() as { identityDrive: string }).identityDrive);
  expect((await copyOut(all.ada, second))[0]?.code).toBe(PhotoError.NOT_FOUND);
  expect((await copyOut(all.ada, own))[0]).toBeNull();
});

it("gives an own video of the album, and no other", async () => {
  const all = await scene();
  const video = { codec: "h264", durationMs: 1_000, width: 640, height: 480, quality: "default" };
  const film = { ext: ".mp4", metadata: { thumb: true, video } };
  const [hers, his] = [await put(all, film), await put(all, { ...film, by: "ben", id: "lake" })];
  expect((await copyOut(all.ben, hers))[0]?.code).toBe(PhotoError.NOT_FOUND);
  const [error, file] = await copyOut(all.ben, his);
  expect([error, file?.name.endsWith(".mp4")]).toEqual([null, true]);
});

it("needs room for what is fetched too", async () => {
  const all = await scene();
  const photo = await put(all);
  all.ben.deps.fs.statfsSync = (() => ({
    bavail: SPARE + JPEG.length * 1.5,
    bsize: 1,
  })) as never;
  expect((await copyOut(all.ben, photo))[0]).toBeNull();
  await letGo(all, photo);
  const [error] = await copyOut(all.ben, { ...photo, batch: "two" });
  expect(error?.code).toBe(PhotoError.VIDEO_NO_SPACE);
  expect(filesOf(all.ben, "two")).toEqual([]);
});

it.each(["before its first bytes", "after its first bytes"])(
  "stops a photo that is fetched when its share is cancelled %s",
  async (when) => {
    const all = await scene();
    const photo = await put(all);
    const drive = await all.driveOn(all.ben, photo.memberKey);
    const stream = new Readable({ read() {} });
    stream.push(JPEG.subarray(0, 1_000));
    const size = JPEG.length;
    const open = { kind: "open", size, metadata: {}, start: 0, end: size - 1, stream };
    let arrive = (_: unknown) => {};
    const opening = new Promise((resolve) => {
      arrive = resolve;
    });
    const read = vi.spyOn(drive, "readRange").mockReturnValue(opening as never);
    if (when === "after its first bytes") arrive(open);
    const answer = copyOut(all.ben, photo);
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    if (when === "after its first bytes") {
      await vi.waitFor(() => expect(filesOf(all.ben)).toHaveLength(1));
    }

    expect(await all.ben.store.cancelCopyOut("one")).toBe(true);
    expect((await answer)[0]?.code).toBe(PhotoError.REQUEST_CANCELLED);
    arrive(open);
    await vi.waitFor(() => expect(stream.destroyed).toBe(true));
    expect(all.ben.deps.fs.existsSync(join(all.ben.deps.cacheDir, "shared-out/one"))).toBe(false);

    read.mockRestore();
    expect((await copyOut(all.ben, photo))[0]?.code).toBe(PhotoError.REQUEST_CANCELLED);
    expect((await copyOut(all.ben, { ...photo, batch: "two" }))[0]).toBeNull();
    expect(filesOf(all.ben)).toEqual([]);
  },
);

it("copies no original to another album", async () => {
  const all = await scene();
  const { id } = await put(all, { by: "ben", metadata: { thumb: true } });
  const [failed, other] = await all.ben.store.createFolder("Home");
  if (failed) throw failed;
  const between = { fromFolderId: all.ben.folderId, toFolderId: other.folder.id };
  const [error] = await all.ben.store.copyTo(id, between);
  expect(error?.message).toContain("smaller copies");
  expect((await all.ben.store.list({ all: true })).map((photo) => photo.id)).toEqual([id]);
});

function invokerOf({ store }: Phone) {
  const invoke = createPhotosPlugin({ store }).runtimes?.bare?.invoke;
  const context = { runtime: "bare", payload: new Uint8Array() } as const;
  return (event: string, args: Record<string, unknown>) =>
    invoke?.(event, args, context as never) as unknown as Promise<
      [{ code: string } | null, unknown]
    >;
}

it("moves the files of a share to Downloads on a computer, over the wire", async () => {
  const all = await scene({ ben: { downloadsDir: DOWNLOADS } });
  const photo = await put(all);
  const invoke = invokerOf(all.ben);
  const { folderId, deps } = all.ben;
  const [, file] = await invoke("photos.copyOut", { ...photo, folderId, batch: "one" });
  const { name } = file as { name: string };
  const answer = await invoke("photos.saveOut", { batch: "one", names: [name] });
  expect(answer).toEqual([null, { saved: 1, folder: DOWNLOADS }]);
  expect(Buffer.from(deps.fs.readFileSync(join(DOWNLOADS, name))).equals(JPEG)).toBe(true);
  expect(filesOf(all.ben)).toEqual([]);
  expect(await invoke("photos.cancelCopyOut", { batch: "one" })).toEqual([
    null,
    { cancelled: true },
  ]);
  expect(await invoke("photos.cancelCopyOut", { batch: "../one" })).toEqual([
    null,
    { cancelled: false },
  ]);
});

it("saves nothing on a phone, which has no Downloads folder", async () => {
  const all = await scene();
  const [, file] = await copyOut(all.ben, await put(all));
  const [error] = await all.ben.store.saveOut({ batch: "one", names: [file?.name ?? ""] });
  expect(error?.code).toBeDefined();
  expect(filesOf(all.ben)).toEqual([file?.name]);
});

it("with Sharing turned off, a file of others that waits to be saved is gone, and your own is saved", async () => {
  const all = await scene({ ben: { downloadsDir: DOWNLOADS } });
  const { folderId, store } = all.ben;
  const theirs = await put(all);
  const own = await put(all, { by: "ben", id: "tram" });
  const [, theirFile] = await store.copyOut(theirs.id, { ...theirs, folderId, batch: "one" });
  const [, ownFile] = await store.copyOut(own.id, { ...own, folderId, batch: "one" });
  const names = [theirFile?.name ?? "", ownFile?.name ?? ""];
  expect(filesOf(all.ben).toSorted()).toEqual(names.toSorted());

  const change = { folderId: all.ada.folderId, memberKey: all.ben.key, isOn: false };
  expect((await all.ada.store.setSharing(change))[0]).toBeNull();
  await vi.waitFor(async () => {
    expect((await store.folders()).folders[0]?.isSharingOff).toBe(true);
  });
  // The phone app reads the files itself, so they are gone and not only refused.
  expect(filesOf(all.ben)).toEqual([ownFile?.name]);
  for (const asked of [names, [names[0] ?? ""]]) {
    expect((await store.saveOut({ batch: "one", names: asked }))[0]?.code).toBe(
      PhotoError.NOT_FOUND,
    );
  }
  const [refused] = await store.copyOut(theirs.id, { ...theirs, folderId, batch: "one" });
  expect(refused?.code).toBe(PhotoError.NOT_FOUND);
  expect(await store.saveOut({ batch: "one", names: [ownFile?.name ?? ""] })).toEqual([
    null,
    { saved: 1, folder: DOWNLOADS },
  ]);
});
