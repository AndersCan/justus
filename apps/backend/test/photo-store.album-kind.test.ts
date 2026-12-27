/** An Originals album keeps its kind on every phone and after a restart, and no smaller copy gets into it. */
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import { fakeStoreDeps, joinAsMember, restarted } from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";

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
