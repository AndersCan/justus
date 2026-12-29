/** An Originals album keeps its kind on every phone and after a restart, and no smaller copy gets into it. */
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import { fakeStoreDeps, joinAsMember, peerPhone, restarted } from "./fakes/fake-store-deps.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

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

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return start(fakeStoreDeps({ hub, node, deviceName }));
}

type Phone = Awaited<ReturnType<typeof phone>>;

async function newAlbum({ store }: Phone, kind?: "originals") {
  const [error, made] = await store.createFolder("Hytta", { kind });
  if (error) throw error;
  return made.folder;
}

interface AddCopyOptions {
  /** The album it is showing when not given. */
  folderId?: string;
  folder: string;
}

/** The code the phone answers when a JPEG in `folder` of its cache is added as a smaller copy. */
async function addCopy({ deps, store }: Phone, options: AddCopyOptions) {
  const dir = join(deps.cacheDir, options.folder);
  deps.fs.mkdirSync(dir, { recursive: true });
  const file = join(dir, "beach.jpg");
  deps.fs.writeFileSync(file, JPEG);
  const [error] = await store.add(file, "Beach.jpg", options.folderId);
  return error?.code;
}

it("says the kind of a new album, and nothing for an album of smaller copies", async () => {
  const ada = await phone(createFakeHub(), "Ada");
  expect((await newAlbum(ada, "originals")).kind).toBe("originals");
  expect((await newAlbum(ada)).kind).toBeUndefined();
});

it("takes no smaller copy on the Admin's phone, also after a restart, nor on another phone", async () => {
  const hub = createFakeHub();
  const ada = await phone(hub, "Ada");
  const ben = await phone(hub, "Ben");
  const album = await newAlbum(ada, "originals");
  await joinAsMember(ada.store, album.id, ben.store, album.shareKey);
  const refused = PhotoError.UNSUPPORTED_FORMAT;

  expect(await addCopy(ben, { folder: "picked" })).toBe(refused);
  expect(await addCopy(ada, { folderId: album.id, folder: "picked" })).toBe(refused);

  await ada.store.close();
  const again = await start(restarted(ada.deps));
  expect(await addCopy(again, { folderId: album.id, folder: "picked" })).toBe(refused);
});

it("keeps a staged original, with its place and camera data, out of an album of smaller copies", async () => {
  const ada = await phone(createFakeHub(), "Ada");
  const { id: folderId } = await newAlbum(ada);
  expect(await addCopy(ada, { folderId, folder: "imports/originals" })).toBe(PhotoError.FORBIDDEN);
  expect(await addCopy(ada, { folderId, folder: "picked" })).toBeUndefined();
});

type ReadSmallRest = [maxBytes: number, options?: { timeoutMs?: number }];

/** `phone` before it starts; while `isLate` is set the album's `/folder.json` has not arrived on it. */
async function phoneWithLateFolderFile(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName });
  const late = { isLate: true };
  const { open } = deps.drives;
  deps.drives.open = async (...args: Parameters<typeof open>) => {
    const [failed, drive] = await open.apply(deps.drives, args);
    if (failed) return [failed, null];
    const slow: typeof drive = Object.create(drive);
    slow.readSmall = (path: string, ...rest: ReadSmallRest) =>
      late.isLate && path === "/folder.json"
        ? Promise.resolve(undefined)
        : drive.readSmall(path, ...rest);
    return [null, slow];
  };
  return { ...(await start(deps)), late };
}

async function kindOn({ store }: Phone, name = "Hytta") {
  const { folders } = await store.folders();
  return folders.find((folder) => folder.name === name)?.kind;
}

function untilKind(phone: Phone, kind: string | undefined) {
  return vi.waitFor(async () => {
    const { folders } = await phone.store.folders();
    expect(folders.map((folder) => folder.kind)).toEqual([kind]);
  });
}

it.each([
  { kind: undefined, by: "listing the photos" },
  { kind: "originals" as const, by: "listing the photos" },
  { kind: undefined, by: "a phone that connects" },
])("learns a kind ($kind) that was late while joining, by $by", async ({ kind, by }) => {
  const hub = createFakeHub();
  const ada = await phone(hub, "Ada");
  const { late, ...ben } = await phoneWithLateFolderFile(hub, "Ben");
  const album = await newAlbum(ada, kind);
  await joinAsMember(ada.store, album.id, ben.store, album.shareKey);
  await untilKind(ben, "unread");
  // The looks that follow the Admin's writes while joining are over.
  await new Promise((resolve) => setTimeout(resolve, 1_000));

  late.isLate = false;
  if (by === "listing the photos") await ben.store.list({ all: true });
  else {
    await ada.store.close();
    // Not started: a start writes on the Admin's drive, and that alone makes Ben's phone look again.
    peerPhone(hub, { identityKey: "ab".repeat(32) }).meet(
      ben.deps.drives.discoveryKeyOf(ben.store.identity() ?? ""),
    );
  }
  await untilKind(ben, kind);
});

it.each([
  { kind: undefined, answer: undefined },
  { kind: "originals" as const, answer: PhotoError.UNSUPPORTED_FORMAT },
])("waits for the kind ($kind) when a photo is added just before it arrives", async (row) => {
  const hub = createFakeHub();
  const ada = await phone(hub, "Ada");
  const { late, ...ben } = await phoneWithLateFolderFile(hub, "Ben");
  const album = await newAlbum(ada, row.kind);
  await joinAsMember(ada.store, album.id, ben.store, album.shareKey);
  await untilKind(ben, "unread");
  // The looks that follow the Admin's writes while joining are over.
  await new Promise((resolve) => setTimeout(resolve, 1_000));

  const adding = addCopy(ben, { folder: "picked" });
  await new Promise((resolve) => setTimeout(resolve, 300));
  late.isLate = false;
  expect(await adding).toBe(row.answer);
});

it("waits once, not for each photo, while nobody can say the kind", async () => {
  const hub = createFakeHub();
  const ada = await phone(hub, "Ada");
  const { late, ...ben } = await phoneWithLateFolderFile(hub, "Ben");
  const album = await newAlbum(ada);
  await joinAsMember(ada.store, album.id, ben.store, album.shareKey);
  await untilKind(ben, "unread");
  await new Promise((resolve) => setTimeout(resolve, 1_000));

  const startedAt = Date.now();
  for (let n = 0; n < 4; n += 1) expect(await addCopy(ben, { folder: "picked" })).toBeDefined();
  const tookMs = Date.now() - startedAt;
  expect(tookMs).toBeGreaterThan(1_900);
  expect(tookMs).toBeLessThan(4_000);
  late.isLate = false;
  expect(await addCopy(ben, { folder: "picked" })).toBeUndefined();
});

/** The saved state as the version before the kinds writes it. */
function forgetKinds({ deps }: Phone): void {
  const file = join(deps.storageDir, "justus.json");
  const saved = JSON.parse(String(deps.fs.readFileSync(file, "utf8"))) as {
    folders: { kind?: string }[];
  };
  for (const folder of saved.folders) delete folder.kind;
  deps.fs.writeFileSync(file, JSON.stringify(saved));
}

it("knows an Originals album again after an older version forgot its kind, on both phones", async () => {
  const hub = createFakeHub();
  const ada = await phone(hub, "Ada");
  const ben = await phone(hub, "Ben");
  const album = await newAlbum(ada, "originals");
  await joinAsMember(ada.store, album.id, ben.store, album.shareKey);
  for (const each of [ada, ben]) {
    await each.store.close();
    forgetKinds(each);
    const again = await start(restarted(each.deps));
    expect(await addCopy(again, { folder: "picked" })).toBe(PhotoError.UNSUPPORTED_FORMAT);
    expect(await kindOn(again)).toBe("originals");
  }
});

it("knows it on the Admin's phone as soon as the app has started, before anything is added", async () => {
  const ada = await phone(createFakeHub(), "Ada");
  await newAlbum(ada, "originals");
  await ada.store.close();
  forgetKinds(ada);
  expect(await kindOn(await start(restarted(ada.deps)))).toBe("originals");
});

interface SlowFolderFile {
  /** The file is found after this long; not at all when the reader waits shorter. */
  afterMs: number;
}

/** Ben's phone after an update, in Ada's album, while `/folder.json` is slow to read on it. */
async function updatedWithSlowFolderFile(kind: "originals" | undefined, slow: SlowFolderFile) {
  const hub = createFakeHub();
  const ada = await phone(hub, "Ada");
  const ben = await phone(hub, "Ben");
  const album = await newAlbum(ada, kind);
  await joinAsMember(ada.store, album.id, ben.store, album.shareKey);
  await ben.store.close();
  forgetKinds(ben);
  const deps = restarted(ben.deps);
  const { open } = deps.drives;
  deps.drives.open = async (...args: Parameters<typeof open>) => {
    const [failed, drive] = await open.apply(deps.drives, args);
    if (failed) return [failed, null];
    const late: typeof drive = Object.create(drive);
    late.readSmall = async (path: string, ...rest: ReadSmallRest) => {
      if (path !== "/folder.json") return drive.readSmall(path, ...rest);
      const waitMs = Math.min(slow.afterMs, rest[1]?.timeoutMs ?? slow.afterMs);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      return waitMs < slow.afterMs ? undefined : drive.readSmall(path, ...rest);
    };
    return [null, late];
  };
  return start(deps);
}

it("waits once at most to add to an album of smaller copies whose file cannot be read", async () => {
  const ben = await updatedWithSlowFolderFile(undefined, { afterMs: 20_000 });
  const startedAt = Date.now();
  for (let n = 0; n < 3; n += 1) expect(await addCopy(ben, { folder: "picked" })).toBeUndefined();
  expect(Date.now() - startedAt).toBeLessThan(3_000);
}, 20_000);

it("takes no smaller copy into an Originals album while its kind is still being read", async () => {
  const ben = await updatedWithSlowFolderFile("originals", { afterMs: 1_000 });
  expect(await addCopy(ben, { folder: "picked" })).toBe(PhotoError.UNSUPPORTED_FORMAT);
}, 20_000);

it("keeps an album of smaller copies one when its Admin's drive says something else later", async () => {
  const hub = createFakeHub();
  const ada = await phone(hub, "Ada");
  const ben = await phone(hub, "Ben");
  const album = await newAlbum(ada);
  await joinAsMember(ada.store, album.id, ben.store, album.shareKey);
  await ben.store.close();
  const albumKey = albumKeyFor(ada.deps, { driveKey: album.shareKey });
  const [failed, drive] = await ada.deps.drives.open(album.shareKey, { timeoutMs: 100, albumKey });
  if (failed) throw failed;
  await drive.put("/folder.json", Buffer.from('{"name":"Hytta","kind":"originals"}'));
  const again = await start(restarted(ben.deps));
  expect(await addCopy(again, { folder: "picked" })).toBeUndefined();
  expect(await kindOn(again)).toBeUndefined();
});
