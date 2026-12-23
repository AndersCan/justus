/**
 * A saved album record may carry `albumKeys` (newest first). Start-up opens
 * every drive of the album with the newest key, so a keyed album must keep
 * syncing across a restart; a plain album must too.
 */
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  fakeStoreDeps,
  joinThroughAsk,
  keepsAlbumsPlain,
  restarted,
} from "./fakes/fake-store-deps.ts";

interface UntilOptions {
  ms?: number;
}

interface PhoneDepsOptions {
  deviceName: string;
}

interface SavedFolderOptions {
  folderId: string;
}

interface RestartOptions {
  plain?: boolean;
}

interface KeyedSession {
  anna: Store;
  nils: Store;
  annaDeps: PhoneDeps;
  nilsDeps: PhoneDeps;
  folderId: string;
  nilsFolderId: string;
  keysBeforeRestart: unknown;
}

type Hub = ReturnType<typeof createFakeHub>;
type PhoneDeps = ReturnType<typeof phoneDeps>;
type Store = ReturnType<typeof createPhotoStore>;
type SavedFolder = {
  id: string;
  albumKeys?: unknown;
  keyring?: string;
  shareKey: string;
  pastKeyIds?: Record<string, string>;
};

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** Polls `check` until it holds or the deadline passes; resolves to whether it held. */
async function until(
  check: () => Promise<boolean> | boolean,
  options: UntilOptions = {},
): Promise<boolean> {
  const deadline = Date.now() + (options.ms ?? 5_000);
  let ok = await check();
  while (!ok && Date.now() < deadline) {
    await sleep(20);
    ok = await check();
  }
  return ok;
}

interface RequiredOptions {
  what: string;
}

function required<T>(value: T | undefined, options: RequiredOptions): T {
  if (value === undefined) throw new Error(`missing ${options.what}`);
  return value;
}

function phoneDeps(hub: Hub, options: PhoneDepsOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return fakeStoreDeps({ hub, node, deviceName: options.deviceName });
}

function stateFilePath(deps: PhoneDeps): string {
  return join(deps.storageDir, "justus.json");
}

function savedFolders(deps: PhoneDeps): SavedFolder[] {
  const parsed: { folders: SavedFolder[] } = JSON.parse(
    deps.fs.readFileSync(stateFilePath(deps), "utf8"),
  );
  return parsed.folders;
}

function savedFolder(deps: PhoneDeps, options: SavedFolderOptions): SavedFolder {
  return required(
    savedFolders(deps).find((folder) => folder.id === options.folderId),
    { what: "saved folder record" },
  );
}

/** Removes `albumKeys` from a folder's saved record while the phone is stopped, leaving a plain album. */
function removeAlbumKeys(deps: PhoneDeps, options: SavedFolderOptions) {
  const file = stateFilePath(deps);
  const parsed: { folders: SavedFolder[] } = JSON.parse(deps.fs.readFileSync(file, "utf8"));
  const folder = required(
    parsed.folders.find((f) => f.id === options.folderId),
    { what: "saved folder record" },
  );
  delete folder.albumKeys;
  delete folder.keyring;
  deps.fs.writeFileSync(file, JSON.stringify(parsed));
}

/**
 * Anna is Admin of a shared album, Nils a member, joined through an ask so the
 * album is keyed from creation. Both phones stop; a plain album has its keys
 * removed first, and both restart. Anna restarts on a drive store that makes no
 * album keys when the album is plain, so it stays plain.
 */
async function restartedAlbum(options: RestartOptions = {}): Promise<KeyedSession> {
  const hub = createFakeHub();
  const annaDeps = phoneDeps(hub, { deviceName: "Anna" });
  const nilsDeps = phoneDeps(hub, { deviceName: "Nils" });
  const anna = createPhotoStore(annaDeps);
  const nils = createPhotoStore(nilsDeps);
  await anna.ready();
  await nils.ready();
  const created = await anna.createFolder("Trip");
  if (created[0]) throw created[0];
  const folder = required(created[1], { what: "created folder" }).folder;
  await joinThroughAsk(anna, folder.id, nils, folder.shareKey);
  const joined = required(
    (await nils.folders()).folders.find((f) => f.shareKey === folder.shareKey),
    { what: "joined folder" },
  );
  await anna.close();
  await nils.close();

  const keysBeforeRestart = savedFolder(annaDeps, { folderId: folder.id }).albumKeys;
  if (options.plain) {
    removeAlbumKeys(annaDeps, { folderId: folder.id });
    removeAlbumKeys(nilsDeps, { folderId: joined.id });
  }

  const annaRestarted = options.plain ? keepsAlbumsPlain(restarted(annaDeps)) : restarted(annaDeps);
  const nilsRestarted = restarted(nilsDeps);
  const annaAgain = createPhotoStore(annaRestarted);
  const nilsAgain = createPhotoStore(nilsRestarted);
  await annaAgain.ready();
  await nilsAgain.ready();
  return {
    anna: annaAgain,
    nils: nilsAgain,
    annaDeps: annaRestarted,
    nilsDeps: nilsRestarted,
    folderId: folder.id,
    nilsFolderId: joined.id,
    keysBeforeRestart,
  };
}

/** Each side adds one photo; the other side must list it. Resolves to whether both arrived. */
async function syncBothWays(session: KeyedSession): Promise<boolean> {
  const addedByAnna = await session.anna.addBytes(
    "from-anna.jpg",
    new Uint8Array([1, 2, 3]),
    session.folderId,
  );
  if (addedByAnna[0]) throw addedByAnna[0];
  const seenByNils = await until(async () =>
    (await session.nils.list()).some((p) => p.name === "from-anna.jpg"),
  );
  const addedByNils = await session.nils.addBytes(
    "from-nils.jpg",
    new Uint8Array([4, 5, 6]),
    session.nilsFolderId,
  );
  if (addedByNils[0]) throw addedByNils[0];
  const seenByAnna = await until(async () =>
    (await session.anna.list()).some((p) => p.name === "from-nils.jpg"),
  );
  await session.anna.close();
  await session.nils.close();
  return seenByNils && seenByAnna;
}

describe("keyed albums across a restart", () => {
  it("a keyed album keeps syncing photos both ways after a restart", async () => {
    const session = await restartedAlbum();
    expect(session.keysBeforeRestart).toHaveLength(1);
    expect({
      anna: savedFolder(session.annaDeps, { folderId: session.folderId }).albumKeys,
      nils: savedFolder(session.nilsDeps, { folderId: session.nilsFolderId }).albumKeys,
    }).toEqual({ anna: session.keysBeforeRestart, nils: session.keysBeforeRestart });
    expect(await syncBothWays(session)).toBe(true);
  }, 30_000);

  it("an album record without keys behaves as before", async () => {
    const session = await restartedAlbum({ plain: true });
    expect(savedFolder(session.annaDeps, { folderId: session.folderId }).albumKeys).toBeUndefined();
    expect(await syncBothWays(session)).toBe(true);
  }, 30_000);
});

describe("an album from before album keys", () => {
  it("opens with its photos after a restart, then moves to an encrypted drive", async () => {
    const hub = createFakeHub();
    const annaDeps = phoneDeps(hub, { deviceName: "Anna" });
    const anna = createPhotoStore(annaDeps);
    await anna.ready();
    const created = await anna.createFolder("Trip");
    if (created[0]) throw created[0];
    const folder = required(created[1], { what: "created folder" }).folder;
    const added = await anna.addBytes("before.jpg", new Uint8Array([1, 2, 3]), folder.id);
    if (added[0]) throw added[0];
    await anna.close();
    const oldShareKey = folder.shareKey;
    removeAlbumKeys(annaDeps, { folderId: folder.id });

    // The phone that made the album had no keys: a restart that cannot make one opens it plain.
    const plain = createPhotoStore(keepsAlbumsPlain(restarted(annaDeps)));
    await plain.ready();
    expect({ albumKeys: savedFolder(annaDeps, { folderId: folder.id }).albumKeys }).toEqual({
      albumKeys: undefined,
    });
    expect((await plain.list()).map((p) => p.name)).toEqual(["before.jpg"]);
    await plain.close();

    // A restart that can make keys moves the album once to its first encrypted drive.
    const keyed = createPhotoStore(restarted(annaDeps));
    await keyed.ready();
    const moved = await until(
      () => savedFolder(annaDeps, { folderId: folder.id }).albumKeys !== undefined,
    );
    expect(moved).toBe(true);
    const record = savedFolder(annaDeps, { folderId: folder.id });
    expect({
      keys: record.albumKeys,
      movedOff: record.shareKey !== oldShareKey,
      oldDriveKeyId: record.pastKeyIds?.[oldShareKey],
    }).toEqual({
      keys: expect.any(Array),
      movedOff: true,
      oldDriveKeyId: "plain",
    });
    expect((await keyed.list()).map((p) => p.name)).toEqual(["before.jpg"]);
    await keyed.close();
  }, 30_000);
});

/** Replaces a folder's saved `albumKeys` with entries that cannot be read, while the phone is stopped. */
function damageAlbumKeys(deps: PhoneDeps, options: SavedFolderOptions) {
  const file = stateFilePath(deps);
  const parsed: { folders: SavedFolder[] } = JSON.parse(deps.fs.readFileSync(file, "utf8"));
  const folder = required(
    parsed.folders.find((f) => f.id === options.folderId),
    { what: "saved folder record" },
  );
  folder.albumKeys = [{ id: "not-a-key-id", key: "damaged" }];
  deps.fs.writeFileSync(file, JSON.stringify(parsed));
}

/** Sets a folder's saved keyring while the phone is stopped. */
function setSavedKeyring(deps: PhoneDeps, options: SavedFolderOptions & { keyring: string }) {
  const file = stateFilePath(deps);
  const parsed: { folders: SavedFolder[] } = JSON.parse(deps.fs.readFileSync(file, "utf8"));
  const folder = required(
    parsed.folders.find((f) => f.id === options.folderId),
    { what: "saved folder record" },
  ) as SavedFolder & { keyring?: string };
  folder.keyring = options.keyring;
  deps.fs.writeFileSync(file, JSON.stringify(parsed));
}

describe("an encrypted album whose key is missing", () => {
  it("a member with damaged saved keys is locked while its keyring copy is unreadable, and adds under the album key once it reads", async () => {
    const hub = createFakeHub();
    const annaDeps = phoneDeps(hub, { deviceName: "Anna" });
    const nilsDeps = phoneDeps(hub, { deviceName: "Nils" });
    const anna = createPhotoStore(annaDeps);
    const nils = createPhotoStore(nilsDeps);
    await anna.ready();
    await nils.ready();
    const created = await anna.createFolder("Trip");
    if (created[0]) throw created[0];
    const folder = required(created[1], { what: "created folder" }).folder;
    await joinThroughAsk(anna, folder.id, nils, folder.shareKey);
    const joined = required(
      (await nils.folders()).folders.find((f) => f.shareKey === folder.shareKey),
      { what: "joined folder" },
    );
    await nils.close();
    await anna.close();
    const before = savedFolder(nilsDeps, { folderId: joined.id });
    damageAlbumKeys(nilsDeps, { folderId: joined.id });
    setSavedKeyring(nilsDeps, { folderId: joined.id, keyring: "not-a-keyring" });

    // The Admin is offline and the keyring copy is unreadable: the album is locked, and an add writes nothing.
    const nilsLocked = createPhotoStore(restarted(nilsDeps));
    await nilsLocked.ready();
    const refused = await nilsLocked.addBytes("refused.jpg", new Uint8Array([1, 2, 3]), joined.id);
    expect(refused[0]).toMatchObject({ code: PhotoError.INVALID_KEY });
    expect((await nilsLocked.list()).map((p) => p.name)).not.toContain("refused.jpg");
    await nilsLocked.close();

    // The keyring copy reads again: the phone takes the album key from it, and the add is encrypted under that key.
    setSavedKeyring(nilsDeps, { folderId: joined.id, keyring: before.keyring ?? "" });
    const nilsKeyed = createPhotoStore(restarted(nilsDeps));
    await nilsKeyed.ready();
    const added = await nilsKeyed.addBytes("back.jpg", new Uint8Array([4, 5, 6]), joined.id);
    expect(added[0]).toBeNull();
    expect(savedFolder(nilsDeps, { folderId: joined.id }).albumKeys).toEqual(before.albumKeys);
    expect((await nilsKeyed.list()).map((p) => p.name)).toContain("back.jpg");
    await nilsKeyed.close();
  }, 30_000);

  it("an Admin with damaged saved keys refuses adds, and keeps the damaged value on save", async () => {
    const session = await restartedAlbum();
    await session.anna.close();
    await session.nils.close();
    damageAlbumKeys(session.annaDeps, { folderId: session.folderId });

    const annaDamaged = createPhotoStore(restarted(session.annaDeps));
    await annaDamaged.ready();
    const refused = await annaDamaged.addBytes(
      "plain.jpg",
      new Uint8Array([1, 2, 3]),
      session.folderId,
    );
    expect(refused[0]).toMatchObject({ code: PhotoError.INVALID_KEY });
    expect((await annaDamaged.list()).map((p) => p.name)).not.toContain("plain.jpg");
    await annaDamaged.close();

    const raw = savedFolder(session.annaDeps, { folderId: session.folderId }).albumKeys;
    expect(raw).toEqual([{ id: "not-a-key-id", key: "damaged" }]);
  }, 30_000);

  it("a locked Admin album refuses accepting an ask and removing a member, and can still be deleted", async () => {
    const session = await restartedAlbum();
    await session.anna.close();
    await session.nils.close();
    damageAlbumKeys(session.annaDeps, { folderId: session.folderId });

    const annaDamaged = createPhotoStore(restarted(session.annaDeps));
    await annaDamaged.ready();
    const someone = "cd".repeat(32);
    const accepted = await annaDamaged.respond(session.folderId, someone, true);
    expect(accepted[0]).toMatchObject({ code: PhotoError.INVALID_KEY });
    const removed = await annaDamaged.removeMember(session.folderId, someone);
    expect(removed[0]).toMatchObject({ code: PhotoError.INVALID_KEY });
    const deleted = await annaDamaged.deleteAlbum(session.folderId);
    expect(deleted[0]).toBeNull();
    await annaDamaged.close();
  }, 30_000);

  it("a locked Admin album with an owed key change stays where it is", async () => {
    const session = await restartedAlbum();
    await session.anna.close();
    await session.nils.close();
    const { shareKey } = savedFolder(session.annaDeps, { folderId: session.folderId });
    damageAlbumKeys(session.annaDeps, { folderId: session.folderId });
    const file = stateFilePath(session.annaDeps);
    const saved = JSON.parse(session.annaDeps.fs.readFileSync(file, "utf8"));
    for (const folder of saved.folders) {
      if (folder.id === session.folderId) folder.moveOwed = ["ef".repeat(32)];
    }
    session.annaDeps.fs.writeFileSync(file, JSON.stringify(saved));

    const annaDamaged = createPhotoStore(restarted(session.annaDeps));
    await annaDamaged.ready();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await annaDamaged.close();
    expect(savedFolder(session.annaDeps, { folderId: session.folderId })).toMatchObject({
      shareKey,
      moveOwed: ["ef".repeat(32)],
      albumKeys: [{ id: "not-a-key-id", key: "damaged" }],
    });
  }, 30_000);

  it("a true plain album with no keys ever still accepts adds", async () => {
    const hub = createFakeHub();
    const annaDeps = phoneDeps(hub, { deviceName: "Anna" });
    const anna = createPhotoStore(annaDeps);
    await anna.ready();
    const created = await anna.createFolder("Plain");
    if (created[0]) throw created[0];
    const folder = required(created[1], { what: "created folder" }).folder;
    await anna.close();
    removeAlbumKeys(annaDeps, { folderId: folder.id });

    // A phone that makes no keys opens the album plain: no keyring, no key ids, no keys ever.
    const plain = createPhotoStore(keepsAlbumsPlain(restarted(annaDeps)));
    await plain.ready();
    const added = await plain.addBytes("plain.jpg", new Uint8Array([1, 2, 3]), folder.id);
    expect(added[0]).toBeNull();
    expect((await plain.list()).map((p) => p.name)).toEqual(["plain.jpg"]);
    await plain.close();
  }, 30_000);
});
