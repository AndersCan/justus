/** No album key reaches a log line. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinThroughAsk } from "./fakes/fake-store-deps.ts";
import { smallPhoto } from "./small-photo.ts";

type Hub = ReturnType<typeof createFakeHub>;
type PhoneDeps = ReturnType<typeof phoneDeps>;
type Store = ReturnType<typeof createPhotoStore>;
interface AlbumKey {
  id: string;
  key: string;
}

interface SavedFolder {
  id: string;
  albumKeys?: AlbumKey[];
  pastKeyIds?: Record<string, string>;
}

interface SavedGone {
  id: string;
  albumKeys?: AlbumKey[];
}

interface SavedState {
  folders: SavedFolder[];
  gone: SavedGone[];
}

interface LogEvent {
  event: string;
  fields: Record<string, unknown>;
}

interface UntilOptions {
  ms?: number;
}

interface PhoneDepsOptions {
  deviceName: string;
  logs: LogEvent[];
}

interface AlbumIdOptions {
  folderId: string;
}

interface SharedAlbum {
  hub: Hub;
  annaDeps: PhoneDeps;
  benDeps: PhoneDeps;
  benServer: FakeLoopbackServer;
  cyDeps: PhoneDeps;
  anna: Store;
  ben: Store;
  cyPhone: Store;
  benKey: string;
  folderId: string;
  benFolderId: string;
  cyFolderId: string;
  logs: LogEvent[];
}

interface PhotoNameCheck {
  name: string;
}

// Photos are deduplicated by content hash, so each photo needs its own bytes.
const PHOTO_BYTES = smallPhoto(1, 2, 3);
const AFTER_ANNA_BYTES = smallPhoto(4, 5, 6);
function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** Polls `check` until it holds or the deadline passes; resolves to whether it held. */
async function until(check: () => Promise<boolean>, options: UntilOptions = {}): Promise<boolean> {
  const deadline = Date.now() + (options.ms ?? 10_000);
  let ok = await check();
  while (!ok && Date.now() < deadline) {
    await sleep(20);
    ok = await check();
  }
  return ok;
}

function phoneDeps(hub: Hub, options: PhoneDepsOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return fakeStoreDeps({
    hub,
    node,
    deviceName: options.deviceName,
    log: (event: LogEvent) => options.logs.push(event),
  });
}

function savedState(deps: PhoneDeps): SavedState {
  const file = join(deps.storageDir, "justus.json");
  return JSON.parse(deps.fs.readFileSync(file, "utf8"));
}

function savedAlbumKeys(deps: PhoneDeps, options: AlbumIdOptions): AlbumKey[] {
  const folder = savedState(deps).folders.find((record) => record.id === options.folderId);
  if (!folder?.albumKeys) throw new Error("saved album keys missing");
  return folder.albumKeys;
}

/** Anna creates an encrypted album with one photo; Ben and Cy join it. */
async function encryptedAlbum(): Promise<SharedAlbum> {
  const hub = createFakeHub();
  const logs: LogEvent[] = [];
  const annaDeps = phoneDeps(hub, { deviceName: "Anna", logs });
  const benServer = new FakeLoopbackServer();
  const benDeps = { ...phoneDeps(hub, { deviceName: "Ben", logs }), server: benServer };
  const cyDeps = phoneDeps(hub, { deviceName: "Cy", logs });
  const anna = createPhotoStore(annaDeps);
  const ben = createPhotoStore(benDeps);
  const cyPhone = createPhotoStore(cyDeps);
  await Promise.all([anna.ready(), ben.ready(), cyPhone.ready()]);
  const created = await anna.createFolder("Trip");
  if (created[0]) throw created[0];
  const folder = created[1].folder;
  const added = await anna.addBytes("from-anna.jpg", PHOTO_BYTES, folder.id);
  if (added[0]) throw added[0];
  const benKey = await joinThroughAsk(anna, folder.id, ben, folder.shareKey);
  await joinThroughAsk(anna, folder.id, cyPhone, folder.shareKey);
  // Each phone names the album with its own local folder id.
  const benFolderId = (await ben.folders()).folders[0]?.id ?? "";
  const cyFolderId = (await cyPhone.folders()).folders[0]?.id ?? "";
  return {
    hub,
    annaDeps,
    benDeps,
    benServer,
    cyDeps,
    anna,
    ben,
    cyPhone,
    benKey,
    folderId: folder.id,
    benFolderId,
    cyFolderId,
    logs,
  };
}

async function namesOf(store: Store): Promise<string[]> {
  return (await store.list()).map((photo: PhotoNameCheck) => photo.name);
}

it("no album key reaches a log line, also after a Remove", async () => {
  const album = await encryptedAlbum();
  const { folderId } = album;
  const [albumKey] = savedAlbumKeys(album.annaDeps, { folderId });
  expect((await album.anna.removeMember(folderId, album.benKey))[0]).toBeNull();
  expect((await album.anna.addBytes("after.jpg", AFTER_ANNA_BYTES, folderId))[0]).toBeNull();
  const isShown = await until(async () => (await namesOf(album.cyPhone)).includes("after.jpg"), {
    ms: 20_000,
  });
  expect(isShown).toBe(true);
  await Promise.all([album.anna, album.ben, album.cyPhone].map((store) => store.close()));
  expect(album.logs.length).toBeGreaterThan(0);
  expect(JSON.stringify(album.logs).toLowerCase()).not.toContain(albumKey!.key.toLowerCase());
}, 40_000);
