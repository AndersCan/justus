/**
 * An album saved before album keys existed moves once, on start, to new drives under a fresh
 * album key. The people who follow it read the new key from the keyring and see every photo.
 * A move cut short is run again under a new key into a new drive, and the drive the first
 * attempt wrote never receives the second key. No album key reaches a log line.
 */
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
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
type Drives = FakeDeps["drives"];
type FakeDeps = PhoneDeps;

interface AlbumKey {
  id: string;
  key: string;
}

interface EarlierDrive {
  keyId?: string;
}

interface SavedFolder {
  id: string;
  name?: string;
  driveKey?: string;
  shareKey?: string;
  albumKeys?: AlbumKey[];
  pastKeys?: string[];
  pastKeyIds?: Record<string, string>;
  earlier?: EarlierDrive[];
  [field: string]: unknown;
}

interface SavedState {
  folders: SavedFolder[];
  gone: SavedFolder[];
}

interface LogEvent {
  event: string;
  fields: Record<string, unknown>;
}

interface PhoneDepsOptions {
  deviceName: string;
  logs: LogEvent[];
}

interface PhotoNameCheck {
  name: string;
}

interface PlainAlbum {
  hub: Hub;
  logs: LogEvent[];
  annaDeps: PhoneDeps;
  benDeps: PhoneDeps;
  cyDeps: PhoneDeps;
  anna: Store;
  ben: Store;
  cyPhone: Store;
  folderId: string;
  benFolderId: string;
  cyFolderId: string;
  oldShareKey: string;
}

interface MovedAdmin {
  newShareKey: string;
  newKey: AlbumKey;
}

interface FolderFieldsOptions {
  folderId: string;
  remove: string[];
}

interface FolderIdOptions {
  folderId: string;
}

/** What a drive open is given: how long to wait, and the album key, if any. */
type OpenOptions = Parameters<DriveStore["open"]>[1];

interface CutShort {
  firstKey?: string;
  abandoned?: string;
}

interface PhotoAddOptions {
  name: string;
  bytes: Uint8Array;
  folderId: string;
}

// Photos are deduplicated by content hash, so each photo needs its own bytes.
const ANNA_BYTES = new Uint8Array([1, 2, 3]);
const BEN_BYTES = new Uint8Array([4, 5, 6]);
const CY_BYTES = new Uint8Array([7, 8, 9]);
const ANNA_LATER_BYTES = new Uint8Array([10, 11, 12]);
const BEN_LATER_BYTES = new Uint8Array([13, 14, 15]);
const FIRST_THREE = ["from-anna.jpg", "from-ben.jpg", "from-cy.jpg"];
const TEST_TIMEOUT_MS = 60_000;
const WAIT_MS = 30_000;

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

interface UntilOptions {
  ms?: number;
}

/** Polls `check` until it holds or the deadline passes; resolves to whether it held. */
async function until(check: () => Promise<boolean>, options: UntilOptions = {}): Promise<boolean> {
  const deadline = Date.now() + (options.ms ?? WAIT_MS);
  let ok = await check();
  while (!ok && Date.now() < deadline) {
    await sleep(20);
    ok = await check();
  }
  return ok;
}

interface AssertWithinOptions {
  what: string;
}

/** Throws naming `options.what` when `check` does not hold within the wait. */
async function assertWithin(
  check: () => Promise<boolean>,
  options: AssertWithinOptions,
): Promise<void> {
  if (!(await until(check))) throw new Error(`Timed out waiting for ${options.what}`);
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

function stateFilePath(deps: PhoneDeps): string {
  return join(deps.storageDir, "justus.json");
}

function savedState(deps: PhoneDeps): SavedState {
  return JSON.parse(deps.fs.readFileSync(stateFilePath(deps), "utf8"));
}

function savedFolder(deps: PhoneDeps, options: FolderIdOptions): SavedFolder | undefined {
  return savedState(deps).folders.find((record) => record.id === options.folderId);
}

function savedAlbumKeys(deps: PhoneDeps, options: FolderIdOptions): AlbumKey[] {
  const folder = savedFolder(deps, options);
  if (!folder?.albumKeys) throw new Error("saved album keys missing");
  return folder.albumKeys;
}

/** Every album key hex a phone has saved, live or gone, for any album. */
function allSavedKeyHex(deps: PhoneDeps): string[] {
  const state = savedState(deps);
  return [...state.folders, ...state.gone].flatMap((record) =>
    (record.albumKeys ?? []).map((albumKey) => albumKey.key),
  );
}

/** Deletes the named fields of one saved folder record while the phone is stopped. */
function removeSavedFields(deps: PhoneDeps, options: FolderFieldsOptions): void {
  const state = savedState(deps);
  const folder = state.folders.find((record) => record.id === options.folderId);
  if (!folder) throw new Error("missing saved folder record");
  for (const name of options.remove) delete folder[name];
  deps.fs.writeFileSync(stateFilePath(deps), JSON.stringify(state));
}

async function folderOf(store: Store, options: FolderIdOptions) {
  return (await store.folders()).folders.find((folder) => folder.id === options.folderId);
}

async function namesOf(store: Store): Promise<string[]> {
  return (await store.list()).map((photo: PhotoNameCheck) => photo.name);
}

async function addPhoto(store: Store, options: PhotoAddOptions): Promise<void> {
  const added = await store.addBytes(options.name, options.bytes, options.folderId);
  if (added[0]) throw added[0];
}

interface ShowsAllOptions {
  names: string[];
}

async function showsAll(store: Store, options: ShowsAllOptions): Promise<boolean> {
  const seen = await namesOf(store);
  return options.names.every((name) => seen.includes(name));
}

async function closeAll(stores: Store[]): Promise<void> {
  await Promise.all(stores.map((store) => store.close()));
}

interface RewriteFolderPlainOptions {
  hub: Hub;
  folderId: string;
}

/**
 * Rewrites the album's /folder.json as a plain album would have it: name and version only, no
 * key id. Runs while Anna's store still holds the share drive open.
 */
async function rewriteFolderPlain(
  deps: PhoneDeps,
  options: RewriteFolderPlainOptions,
): Promise<void> {
  const folder = savedFolder(deps, { folderId: options.folderId });
  if (!folder?.driveKey) throw new Error("missing saved folder record");
  const driveKey = folder.driveKey;
  const opened = await deps.drives.open(driveKey, {
    timeoutMs: 10_000,
    albumKey: albumKeyFor(options.hub, driveKey),
  });
  if (opened[0]) throw opened[0];
  await opened[1].put(
    "/folder.json",
    Buffer.from(JSON.stringify({ name: folder.name, version: 1 }), "utf8"),
  );
  await deps.drives.release(opened[1]);
}

/**
 * Anna creates "Trip" with photo A; Ben and Cy join; Ben adds B and Cy adds C. Then the album
 * is made plain on disk and every phone is stopped, so the next start sees a plain album.
 */
async function plainAlbum(): Promise<PlainAlbum> {
  const hub = createFakeHub();
  const logs: LogEvent[] = [];
  const annaDeps = phoneDeps(hub, { deviceName: "Anna", logs });
  const benDeps = phoneDeps(hub, { deviceName: "Ben", logs });
  const cyDeps = phoneDeps(hub, { deviceName: "Cy", logs });
  const anna = createPhotoStore(annaDeps);
  const ben = createPhotoStore(benDeps);
  const cyPhone = createPhotoStore(cyDeps);
  await Promise.all([anna.ready(), ben.ready(), cyPhone.ready()]);

  const created = await anna.createFolder("Trip");
  if (created[0]) throw created[0];
  const folder = created[1].folder;
  await addPhoto(anna, { name: "from-anna.jpg", bytes: ANNA_BYTES, folderId: folder.id });
  await joinThroughAsk(anna, folder.id, ben, folder.shareKey);
  await joinThroughAsk(anna, folder.id, cyPhone, folder.shareKey);
  const benFolderId = (await ben.folders()).folders[0]?.id ?? "";
  const cyFolderId = (await cyPhone.folders()).folders[0]?.id ?? "";
  await addPhoto(ben, { name: "from-ben.jpg", bytes: BEN_BYTES, folderId: benFolderId });
  await addPhoto(cyPhone, { name: "from-cy.jpg", bytes: CY_BYTES, folderId: cyFolderId });
  await assertWithin(
    async () => {
      const results = await Promise.all(
        [anna, ben, cyPhone].map((s) => showsAll(s, { names: FIRST_THREE })),
      );
      return results.every(Boolean);
    },
    { what: "all three phones to list A, B and C" },
  );

  await rewriteFolderPlain(annaDeps, { hub, folderId: folder.id });
  const oldShareKey = folder.shareKey;
  await closeAll([anna, ben, cyPhone]);

  removeSavedFields(annaDeps, { folderId: folder.id, remove: ["albumKeys", "keyEntries"] });
  removeSavedFields(benDeps, {
    folderId: benFolderId,
    remove: ["albumKeys", "keyring", "pastKeyIds"],
  });
  removeSavedFields(cyDeps, {
    folderId: cyFolderId,
    remove: ["albumKeys", "keyring", "pastKeyIds"],
  });
  return {
    hub,
    logs,
    annaDeps,
    benDeps,
    cyDeps,
    anna,
    ben,
    cyPhone,
    folderId: folder.id,
    benFolderId,
    cyFolderId,
    oldShareKey,
  };
}

/** Starts a fresh store on the same storage as `deps`, after an app restart. */
function startStore(deps: PhoneDeps): Store {
  return createPhotoStore(restarted(deps));
}

interface WaitForAdminMoveOptions {
  folderId: string;
}

/** Waits until Anna's saved record holds one album key and a new share key; returns both. */
async function waitForAdminMove(
  deps: PhoneDeps,
  options: WaitForAdminMoveOptions,
): Promise<MovedAdmin> {
  await assertWithin(
    () => {
      const record = savedFolder(deps, { folderId: options.folderId });
      return Promise.resolve((record?.albumKeys?.length ?? 0) === 1);
    },
    { what: "the Admin to save her first album key" },
  );
  const record = savedFolder(deps, { folderId: options.folderId });
  const newKey = savedAlbumKeys(deps, { folderId: options.folderId })[0];
  if (!record?.shareKey || !newKey) throw new Error("Admin record incomplete");
  return { newShareKey: record.shareKey, newKey };
}

interface WaitForFollowerOptions {
  folderId: string;
  store: Store;
  moved: MovedAdmin;
}

/** Waits until a member's saved record follows the Admin: the Admin's key id and new share key. */
async function waitForFollower(deps: PhoneDeps, options: WaitForFollowerOptions): Promise<void> {
  await assertWithin(
    async () => {
      const record = savedFolder(deps, { folderId: options.folderId });
      const keyId = record?.albumKeys?.[0]?.id;
      const shareKey = (await folderOf(options.store, { folderId: options.folderId }))?.shareKey;
      return keyId === options.moved.newKey.id && shareKey === options.moved.newShareKey;
    },
    { what: "a member to follow the Admin's move" },
  );
}

interface ExpectPlainMovedOptions {
  folderId: string;
  oldShareKey: string;
}

/** Checks the Admin's saved record after a first-key move from a plain album. */
function expectPlainMoved(deps: PhoneDeps, options: ExpectPlainMovedOptions) {
  const record = savedFolder(deps, { folderId: options.folderId });
  const earlier = record?.earlier ?? [];
  expect({
    keys: record?.albumKeys?.length,
    moved: record?.shareKey !== options.oldShareKey,
    pastHasOld: record?.pastKeys?.includes(options.oldShareKey),
    pastKeyId: record?.pastKeyIds?.[options.oldShareKey],
    earlierCount: earlier.length,
    earlierPlain: earlier.every((drive) => drive.keyId === undefined),
  }).toEqual({
    keys: 1,
    moved: true,
    pastHasOld: true,
    pastKeyId: "plain",
    earlierCount: 2,
    earlierPlain: true,
  });
}

/**
 * A drive store that cuts the first move short: once the move has written its new drive under
 * the first new album key, reopening that drive fails, so the move stops before it is saved.
 * Every other call is the real store's.
 */
function cutShortDrives(deps: PhoneDeps, cut: CutShort): Drives {
  const drives: Drives = Object.create(deps.drives);
  drives.newAlbumKey = () => {
    const made = deps.drives.newAlbumKey();
    if (!made[0] && cut.firstKey === undefined) cut.firstKey = made[1].key;
    return made;
  };
  drives.open = (key: string, options: OpenOptions) => {
    const hex = options.albumKey ? Buffer.from(options.albumKey).toString("hex") : undefined;
    const isFirstKeyMove = cut.abandoned === undefined && hex !== undefined && hex === cut.firstKey;
    if (isFirstKeyMove) {
      cut.abandoned = key;
      return Promise.resolve([new Error("cut short"), null]);
    }
    return deps.drives.open(key, options);
  };
  return drives;
}

describe("an album saved before album keys", () => {
  it(
    "a plain album moves to its first key on start, and every member sees every photo",
    async () => {
      const album = await plainAlbum();
      const annaDeps = restarted(album.annaDeps);
      const anna = createPhotoStore(annaDeps);
      const ben = startStore(album.benDeps);
      const cyPhone = startStore(album.cyDeps);
      const stores = [anna, ben, cyPhone];
      try {
        await Promise.all(stores.map((store) => store.ready()));
        const moved = await waitForAdminMove(annaDeps, { folderId: album.folderId });
        expectPlainMoved(annaDeps, { folderId: album.folderId, oldShareKey: album.oldShareKey });
        expect(album.hub.writerAlbumKeys.get(moved.newShareKey)).toBe(moved.newKey.key);

        await waitForFollower(album.benDeps, {
          folderId: album.benFolderId,
          store: ben,
          moved,
        });
        await waitForFollower(album.cyDeps, {
          folderId: album.cyFolderId,
          store: cyPhone,
          moved,
        });
        await assertWithin(
          async () => {
            const results = await Promise.all(
              stores.map((s) => showsAll(s, { names: FIRST_THREE })),
            );
            return results.every(Boolean);
          },
          { what: "every phone to list A, B and C after the move" },
        );

        await addPhoto(anna, {
          name: "later-anna.jpg",
          bytes: ANNA_LATER_BYTES,
          folderId: album.folderId,
        });
        await addPhoto(ben, {
          name: "later-ben.jpg",
          bytes: BEN_LATER_BYTES,
          folderId: album.benFolderId,
        });
        const all = [...FIRST_THREE, "later-anna.jpg", "later-ben.jpg"];
        await assertWithin(
          async () => {
            const results = await Promise.all(stores.map((s) => showsAll(s, { names: all })));
            return results.every(Boolean);
          },
          { what: "every phone to list all five photos" },
        );

        const keyHex = [
          ...allSavedKeyHex(album.annaDeps),
          ...allSavedKeyHex(album.benDeps),
          ...allSavedKeyHex(album.cyDeps),
        ];
        expect(keyHex.length).toBeGreaterThan(0);
        const logText = JSON.stringify(album.logs).toLowerCase();
        for (const hex of keyHex) expect(logText.includes(hex.toLowerCase())).toBe(false);
      } finally {
        await closeAll(stores);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "the move finishes when the Admin restarts with her members away",
    async () => {
      const album = await plainAlbum();
      const anna = createPhotoStore(restarted(album.annaDeps));
      try {
        await anna.ready();
        await assertWithin(
          () => {
            const record = savedFolder(album.annaDeps, { folderId: album.folderId });
            return Promise.resolve((record?.albumKeys?.length ?? 0) === 1);
          },
          { what: "Anna's saved record to hold her album key with the members away" },
        );
      } finally {
        await anna.close();
      }

      const annaDeps = restarted(album.annaDeps);
      const benDeps = restarted(album.benDeps);
      const cyDeps = restarted(album.cyDeps);
      const stores = [
        createPhotoStore(annaDeps),
        createPhotoStore(benDeps),
        createPhotoStore(cyDeps),
      ];
      const [annaAgain, ben, cyPhone] = stores;
      try {
        await Promise.all(stores.map((store) => store.ready()));
        const moved = await waitForAdminMove(annaDeps, { folderId: album.folderId });
        await waitForFollower(benDeps, { folderId: album.benFolderId, store: ben, moved });
        await waitForFollower(cyDeps, { folderId: album.cyFolderId, store: cyPhone, moved });
        await assertWithin(
          async () => {
            const results = await Promise.all(
              stores.map((s) => showsAll(s, { names: FIRST_THREE })),
            );
            return results.every(Boolean);
          },
          { what: "every phone to list A, B and C" },
        );
        expect(await showsAll(annaAgain, { names: FIRST_THREE })).toBe(true);
      } finally {
        await closeAll(stores);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "a move cut short is run again under a new key into a new drive",
    async () => {
      const album = await plainAlbum();
      const cut: CutShort = {};
      const cutDeps = restarted(album.annaDeps);
      const drives = cutShortDrives(cutDeps, cut);
      const cutAnna = createPhotoStore({ ...cutDeps, drives });
      try {
        await cutAnna.ready();
        await assertWithin(() => Promise.resolve(cut.abandoned !== undefined), {
          what: "the first move to be cut short",
        });
      } finally {
        await cutAnna.close();
      }
      const firstKey = cut.firstKey;
      const abandoned = cut.abandoned;
      if (firstKey === undefined || abandoned === undefined) throw new Error("no cut recorded");

      const cutRecord = savedFolder(album.annaDeps, { folderId: album.folderId });
      expect(cutRecord?.albumKeys).toBeUndefined();
      expect(cutRecord?.shareKey).toBe(album.oldShareKey);

      const annaDeps = restarted(album.annaDeps);
      const benDeps = restarted(album.benDeps);
      const cyDeps = restarted(album.cyDeps);
      const stores = [
        createPhotoStore(annaDeps),
        createPhotoStore(benDeps),
        createPhotoStore(cyDeps),
      ];
      const [, ben, cyPhone] = stores;
      try {
        await Promise.all(stores.map((store) => store.ready()));
        const moved = await waitForAdminMove(annaDeps, { folderId: album.folderId });
        expect(moved.newKey.key).not.toBe(firstKey);
        expect(moved.newShareKey).not.toBe(abandoned);
        expect(album.hub.writerAlbumKeys.get(moved.newShareKey)).toBe(moved.newKey.key);
        expect(album.hub.writerAlbumKeys.get(abandoned)).toBe(firstKey);

        await waitForFollower(benDeps, { folderId: album.benFolderId, store: ben, moved });
        await waitForFollower(cyDeps, { folderId: album.cyFolderId, store: cyPhone, moved });
        await assertWithin(
          async () => {
            const results = await Promise.all(
              stores.map((s) => showsAll(s, { names: FIRST_THREE })),
            );
            return results.every(Boolean);
          },
          { what: "every phone to list A, B and C after the cut-short move" },
        );
      } finally {
        await closeAll(stores);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
