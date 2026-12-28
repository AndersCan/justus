/**
 * An encrypted album that moves to new drives gets a new album key. A phone
 * removed before holds no key that opens them, the people who stay get the new
 * key through the keyring, and no album key reaches a log line.
 */
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { hasKeyEntry, readKeyEntry } from "../src/albums/keyring.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { moveAlbum } from "./fakes/move-album.ts";
import { smallPhoto } from "./small-photo.ts";

type Hub = ReturnType<typeof createFakeHub>;
type PhoneDeps = ReturnType<typeof phoneDeps>;
type Store = ReturnType<typeof createPhotoStore>;
interface FolderRow {
  id: string;
  shareKey: string;
  driveKey: string;
}
type KeyringPorts = Parameters<typeof readKeyEntry>[0];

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

interface FolderFile {
  keyring?: string;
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

interface OpenOwnKeyOptions {
  hub: Hub;
  deps: PhoneDeps;
  driveKey: string;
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

interface RemovedAlbum {
  oldShareKey: string;
  newShareKey: string;
  oldKey: AlbumKey;
  newKey: AlbumKey;
}

interface AfterRemoveOptions {
  newShareKey: string;
}

interface KeyringLookupOptions {
  keyringKey: string;
  identity: string;
}

interface EntryReadOptions {
  identity: string;
  timeoutMs: number;
}

interface PhotoNameCheck {
  name: string;
}

// Photos are deduplicated by content hash, so each photo needs its own bytes.
const PHOTO_BYTES = smallPhoto(1, 2, 3);
const AFTER_ANNA_BYTES = smallPhoto(4, 5, 6);
const CY_BYTES = smallPhoto(7, 8, 9);
const ENTRY_TIMEOUT_MS = 2_000;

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

/** Every album key a phone has saved for this album, live or gone. */
function heldKeys(deps: PhoneDeps, options: AlbumIdOptions): AlbumKey[] {
  const state = savedState(deps);
  const live = state.folders.filter((record) => record.id === options.folderId);
  const gone = state.gone.filter((record) => record.id === options.folderId);
  return [...live, ...gone].flatMap((record) => record.albumKeys ?? []);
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

async function closeAll(stores: Store[]): Promise<void> {
  await Promise.all(stores.map((store) => store.close()));
}

async function folderOf(store: Store, options: AlbumIdOptions): Promise<FolderRow | undefined> {
  return (await store.folders()).folders.find((folder) => folder.id === options.folderId);
}

async function namesOf(store: Store): Promise<string[]> {
  return (await store.list()).map((photo: PhotoNameCheck) => photo.name);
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

async function identityOf(deps: PhoneDeps): Promise<string> {
  const own = await deps.drives.openOwn("");
  const identity = own.key;
  await deps.drives.release(own);
  return identity;
}

/** The keys an identity's keyring entry holds, or undefined when the entry is missing or unreadable. */
async function entryKeys(
  ports: KeyringPorts,
  options: EntryReadOptions,
): Promise<AlbumKey[] | undefined> {
  const [error, keys] = await readKeyEntry(ports, {
    identity: options.identity,
    timeoutMs: options.timeoutMs,
  });
  if (error) return undefined;
  return keys ?? undefined;
}

/** Opens the keyring drive as `deps` and reads `keyringKey`'s entry for `identity`. */
async function keyringKeysFor(
  deps: PhoneDeps,
  options: KeyringLookupOptions,
): Promise<AlbumKey[] | undefined> {
  const [openError, keyring] = await deps.drives.open(options.keyringKey, {
    timeoutMs: ENTRY_TIMEOUT_MS,
  });
  if (openError || !keyring) return undefined;
  try {
    return await entryKeys(
      { keyring, drives: deps.drives },
      { identity: options.identity, timeoutMs: ENTRY_TIMEOUT_MS },
    );
  } finally {
    await deps.drives.release(keyring);
  }
}

/** Anna removes Ben, which moves nothing, and then her album moves; returns the album's old and new share keys and its newest album keys. */
async function removeBenAndMove(album: SharedAlbum): Promise<RemovedAlbum> {
  const folderId = album.folderId;
  const oldShareKey = (await folderOf(album.anna, { folderId }))?.shareKey;
  if (!oldShareKey) throw new Error("album not listed");
  const [oldKey] = savedAlbumKeys(album.annaDeps, { folderId });
  if (!oldKey) throw new Error("album key missing");
  const [removeError] = await album.anna.removeMember(folderId, album.benKey);
  if (removeError) throw removeError;
  expect((await folderOf(album.anna, { folderId }))?.shareKey).toBe(oldShareKey);
  expect(savedAlbumKeys(album.annaDeps, { folderId })).toEqual([oldKey]);
  const admin = { deps: album.annaDeps, store: album.anna };
  const newShareKey = await moveAlbum(admin, { folderId });
  album.annaDeps = admin.deps;
  album.anna = admin.store;
  const [newKey] = savedAlbumKeys(album.annaDeps, { folderId });
  if (!newKey) throw new Error("new album key missing");
  return { oldShareKey, newShareKey, oldKey, newKey };
}

/** After a Remove: Anna adds a photo, Cy sees it and adds one, and Anna sees Cy's. Returns Cy's folder id. */
async function addAfterRemove(album: SharedAlbum, options: AfterRemoveOptions): Promise<string> {
  const afterAdded = await album.anna.addBytes("after-anna.jpg", AFTER_ANNA_BYTES, album.folderId);
  if (afterAdded[0]) throw afterAdded[0];
  const cyShowsBoth = await until(
    async () => {
      const names = await namesOf(album.cyPhone);
      return names.includes("from-anna.jpg") && names.includes("after-anna.jpg");
    },
    { ms: 20_000 },
  );
  if (!cyShowsBoth) throw new Error("Cy never saw the photos added after the Remove");
  const cyFolder = await folderOf(album.cyPhone, { folderId: album.cyFolderId });
  if (!cyFolder) throw new Error("album not listed on Cy's phone");
  const cyAdded = await album.cyPhone.addBytes("from-cy.jpg", CY_BYTES, cyFolder.id);
  if (cyAdded[0]) throw cyAdded[0];
  const annaShowsCy = await until(async () => (await namesOf(album.anna)).includes("from-cy.jpg"), {
    ms: 20_000,
  });
  if (!annaShowsCy) throw new Error("Anna never saw Cy's photo");
  const cySwitched = await until(
    async () =>
      (await folderOf(album.cyPhone, { folderId: album.cyFolderId }))?.shareKey ===
      options.newShareKey,
    { ms: 20_000 },
  );
  if (!cySwitched) throw new Error("Cy's album never moved to the new share key");
  return cyFolder.id;
}

describe("the new key of an album that moves after a Remove", () => {
  it("the removed phone cannot open the album's new drives with any key it holds", async () => {
    const album = await encryptedAlbum();
    const removed = await removeBenAndMove(album);
    const benKeys = heldKeys(album.benDeps, { folderId: album.benFolderId });
    expect(benKeys).toEqual([removed.oldKey]);

    const openErrors = await Promise.all(
      benKeys.map(async (benKey) => {
        const [openError] = await album.benDeps.drives.open(removed.newShareKey, {
          timeoutMs: 1_000,
          albumKey: Buffer.from(benKey.key, "hex"),
        });
        return openError;
      }),
    );
    expect(openErrors.map((openError: unknown) => openError instanceof Error)).toEqual(
      benKeys.map(() => true),
    );
    await closeAll([album.anna, album.ben, album.cyPhone]);
  }, 40_000);

  it("the removed person's keyring entry is gone and the people who stay hold the new key first", async () => {
    const album = await encryptedAlbum();
    const removed = await removeBenAndMove(album);
    const newDrive = await openOwnKey({
      hub: album.hub,
      deps: album.annaDeps,
      driveKey: removed.newShareKey,
    });
    const folderText = await newDrive.readSmall("/folder.json", 64 * 1024);
    await album.annaDeps.drives.release(newDrive);
    if (folderText === undefined) throw new Error("folder.json not found");
    const folder: FolderFile = JSON.parse(folderText);
    if (!folder.keyring) throw new Error("keyring key missing from folder.json");
    const keyringKey = folder.keyring;

    const benIdentity = await identityOf(album.benDeps);
    const keyring = await openOwnKey({
      hub: album.hub,
      deps: album.annaDeps,
      driveKey: keyringKey,
    });
    expect(await hasKeyEntry(keyring, { identity: benIdentity })).toBe(false);
    await album.annaDeps.drives.release(keyring);
    // Ben's phone may never hear that the entry went; the copy it kept holds only the key it had.
    const benKeys = await keyringKeysFor(album.benDeps, { keyringKey, identity: benIdentity });
    if (benKeys) expect(benKeys).toEqual([removed.oldKey]);

    const cyIdentity = await identityOf(album.cyDeps);
    const seen: { keys?: AlbumKey[] } = {};
    const cyHasEntry = await until(
      async () => {
        seen.keys = await keyringKeysFor(album.cyDeps, { keyringKey, identity: cyIdentity });
        return seen.keys !== undefined;
      },
      { ms: 10_000 },
    );
    expect(cyHasEntry).toBe(true);
    const cyIds = (seen.keys ?? []).map((albumKey) => albumKey.id);
    expect(cyIds).toEqual([removed.newKey.id, removed.oldKey.id]);
    await closeAll([album.anna, album.ben, album.cyPhone]);
  }, 40_000);

  it("people who stay see photos added after the Remove, and add to the new drives under the new key", async () => {
    const album = await encryptedAlbum();
    expect(await until(async () => (await namesOf(album.ben)).length === 1)).toBe(true);
    // Ben opens the photo, so his phone holds it.
    const [photo] = await album.ben.list();
    if (!photo) throw new Error("photo not listed on Ben's phone");
    await album.benServer.getForTest(new URL(photo.url).pathname);
    const removed = await removeBenAndMove(album);
    const cyFolderId = await addAfterRemove(album, { newShareKey: removed.newShareKey });

    const cyFolder = await folderOf(album.cyPhone, { folderId: album.cyFolderId });
    expect(cyFolder?.id).toBe(cyFolderId);
    if (!cyFolder) throw new Error("album not listed on Cy's phone");
    expect(album.hub.writerAlbumKeys.get(cyFolder.driveKey)).toBe(removed.newKey.key);

    const benNames = await namesOf(album.ben);
    expect(benNames).toEqual(["from-anna.jpg"]);
    await closeAll([album.anna, album.ben, album.cyPhone]);
  }, 40_000);

  it("no album key reaches a log line", async () => {
    const album = await encryptedAlbum();
    const removed = await removeBenAndMove(album);
    await addAfterRemove(album, { newShareKey: removed.newShareKey });
    await closeAll([album.anna, album.ben, album.cyPhone]);

    expect(album.logs.length).toBeGreaterThan(0);
    const logText = JSON.stringify(album.logs).toLowerCase();
    expect(logText.includes(removed.oldKey.key.toLowerCase())).toBe(false);
    expect(logText.includes(removed.newKey.key.toLowerCase())).toBe(false);
  }, 40_000);

  it("after a restart the Admin opens the old drives with the key they were made with", async () => {
    const album = await encryptedAlbum();
    const removed = await removeBenAndMove(album);
    await closeAll([album.anna, album.ben, album.cyPhone]);

    const restartLogs: LogEvent[] = [];
    album.annaDeps.log = (event: LogEvent) => restartLogs.push(event);
    const annaAgain = createPhotoStore(restarted(album.annaDeps));
    await annaAgain.ready();
    const annaSeesOld = await until(
      async () => (await namesOf(annaAgain)).includes("from-anna.jpg"),
      { ms: 20_000 },
    );
    expect(annaSeesOld).toBe(true);
    // The fake records the key the owner last opened a drive with: a reopen under the newest key would overwrite it.
    expect(album.hub.writerAlbumKeys.get(removed.oldShareKey)).toBe(removed.oldKey.key);
    await annaAgain.close();

    const pastErrors = restartLogs.filter(
      (event) => event.event === "error" && event.fields.where === "admin.past",
    );
    expect(pastErrors).toEqual([]);
    const saved = savedState(album.annaDeps).folders.find((record) => record.id === album.folderId);
    expect(saved?.pastKeyIds?.[removed.oldShareKey]).toBe(removed.oldKey.id);
  }, 40_000);
});
