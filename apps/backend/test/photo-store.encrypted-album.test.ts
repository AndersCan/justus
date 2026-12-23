/**
 * A Remove leaves an encrypted album on its drives under its key, and the key
 * itself is in no plain file of the album. A deleted album's gone
 * record keeps its keys so it reopens after a restart.
 */
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { fakeStoreDeps, joinThroughAsk, restarted } from "./fakes/fake-store-deps.ts";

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

interface FolderFile {
  keyId?: string;
  keyring?: string;
}

interface UntilOptions {
  ms?: number;
}

interface PhoneDepsOptions {
  deviceName: string;
}

interface AlbumIdOptions {
  folderId: string;
}

interface OpenOwnKeyOptions {
  deps: PhoneDeps;
  driveKey: string;
}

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
  return fakeStoreDeps({ hub, node, deviceName: options.deviceName });
}

function savedState(deps: PhoneDeps): SavedState {
  const file = join(deps.storageDir, "justus.json");
  return JSON.parse(deps.fs.readFileSync(file, "utf8"));
}

function savedAlbumKeys(deps: PhoneDeps, options: AlbumIdOptions): AlbumKey[] {
  const folder = savedState(deps).folders.find((f) => f.id === options.folderId);
  if (!folder?.albumKeys) throw new Error("saved album keys missing");
  return folder.albumKeys;
}

/** Anna creates an encrypted album with one photo; Ben and Cy join it. */
async function encryptedAlbum() {
  const hub = createFakeHub();
  const annaDeps = phoneDeps(hub, { deviceName: "Anna" });
  const anna = createPhotoStore(annaDeps);
  const ben = createPhotoStore(phoneDeps(hub, { deviceName: "Ben" }));
  const cyPhone = createPhotoStore(phoneDeps(hub, { deviceName: "Cy" }));
  await Promise.all([anna.ready(), ben.ready(), cyPhone.ready()]);
  const created = await anna.createFolder("Trip");
  if (created[0]) throw created[0];
  const folder = created[1].folder;
  const added = await anna.addBytes("from-anna.jpg", new Uint8Array([1, 2, 3]), folder.id);
  if (added[0]) throw added[0];
  const benKey = await joinThroughAsk(anna, folder.id, ben, folder.shareKey);
  await joinThroughAsk(anna, folder.id, cyPhone, folder.shareKey);
  return { hub, annaDeps, anna, ben, cyPhone, benKey, folderId: folder.id };
}

async function closeAll(stores: Store[]): Promise<void> {
  await Promise.all(stores.map((store) => store.close()));
}

async function currentShareKey(store: Store, options: AlbumIdOptions): Promise<string> {
  const found = (await store.folders()).folders.find((f) => f.id === options.folderId);
  if (!found) throw new Error("album not listed");
  return found.shareKey;
}

/** Opens a drive with the album key its owner opened it with, as the phone does. */
async function openOwnKey(options: OpenOwnKeyOptions) {
  const [error, drive] = await options.deps.drives.open(options.driveKey, {
    timeoutMs: 1_000,
    albumKey: albumKeyFor(options.deps, { driveKey: options.driveKey }),
  });
  if (error) throw error;
  return drive;
}

describe("an encrypted album's keys", () => {
  it("a Remove keeps an encrypted album under its key, and nobody outside gets that key", async () => {
    const album = await encryptedAlbum();
    const folderId = album.folderId;
    const shareKey = await currentShareKey(album.anna, { folderId });
    const [albumKey] = savedAlbumKeys(album.annaDeps, { folderId });
    if (!albumKey) throw new Error("album key missing");
    const [removeError] = await album.anna.removeMember(folderId, album.benKey);
    expect(removeError).toBeNull();
    const [addError] = await album.anna.addBytes("after.jpg", new Uint8Array([4, 5]), folderId);
    expect(addError).toBeNull();

    expect(await currentShareKey(album.anna, { folderId })).toBe(shareKey);
    expect(savedAlbumKeys(album.annaDeps, { folderId })).toEqual([albumKey]);
    expect(album.hub.writerAlbumKeys.get(shareKey)).toBe(albumKey.key);

    const drive = await openOwnKey({ deps: album.annaDeps, driveKey: shareKey });
    const folderText = await drive.readSmall("/folder.json", 64 * 1024);
    if (folderText === undefined) throw new Error("folder.json not found");
    const folder: FolderFile = JSON.parse(folderText);
    expect(folder.keyId).toBe(albumKey.id);
    expect(folder.keyring).toMatch(/^[0-9a-f]{64}$/);
    // The album's files name the key by its id only, the list of removed people too.
    expect(folderText).not.toContain(albumKey.key);
    const removedText = await drive.readSmall("/removed-people.json", 64 * 1024);
    expect(removedText).toContain(album.benKey);
    expect(removedText).not.toContain(albumKey.key);

    // Someone who only has the link's drive key opens nothing.
    const stranger = phoneDeps(album.hub, { deviceName: "Stranger" });
    const [strangerError] = await stranger.drives.open(shareKey, { timeoutMs: 1_000 });
    expect(strangerError).toBeInstanceOf(Error);

    const cyPhoneSeesPhotos = await until(async () => {
      const names = (await album.cyPhone.list()).map((photo) => photo.name);
      return names.includes("from-anna.jpg") && names.includes("after.jpg");
    });
    await closeAll([album.anna, album.ben, album.cyPhone]);
    expect(cyPhoneSeesPhotos).toBe(true);
  }, 40_000);

  it("a deleted encrypted album reopens with its key after a restart", async () => {
    const album = await encryptedAlbum();
    const folderId = album.folderId;
    const keys = savedAlbumKeys(album.annaDeps, { folderId });
    const [deleteError] = await album.anna.deleteAlbum(folderId);
    expect(deleteError).toBeNull();
    await closeAll([album.anna, album.ben, album.cyPhone]);

    const gone = savedState(album.annaDeps).gone.find((g) => g.id === folderId);
    expect(gone?.albumKeys).toEqual(keys);

    const logs: LogEvent[] = [];
    album.annaDeps.log = (event: LogEvent) => logs.push(event);
    const annaAgain = createPhotoStore(restarted(album.annaDeps));
    await annaAgain.ready();
    await annaAgain.close();

    const reopenErrors = logs.filter(
      (event) => event.event === "error" && event.fields.where === "gone.reopen",
    );
    expect(reopenErrors).toEqual([]);
  }, 40_000);
});
