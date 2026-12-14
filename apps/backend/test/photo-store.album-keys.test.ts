/**
 * A saved album record may carry `albumKeys` (newest first). Start-up opens
 * every drive of the album with the newest key, so a keyed album must keep
 * syncing across a restart; a plain album must too.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { fakeStoreDeps, joinAsMember, restarted } from "./fakes/fake-store-deps.ts";

interface UntilOptions {
  ms?: number;
}

interface PhoneDepsOptions {
  deviceName: string;
}

interface SavedFolderOptions {
  folderId: string;
}

interface SaveKeysOptions extends SavedFolderOptions {
  albumKeys: { id: string; key: string }[];
}

interface KeyedSession {
  anna: Store;
  nils: Store;
  annaDeps: PhoneDeps;
  nilsDeps: PhoneDeps;
  folderId: string;
  nilsFolderId: string;
}

type Hub = ReturnType<typeof createFakeHub>;
type PhoneDeps = ReturnType<typeof phoneDeps>;
type Store = ReturnType<typeof createPhotoStore>;
type SavedFolder = { id: string; albumKeys?: unknown };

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

/** Writes `albumKeys` into the saved record of a folder while the phone is stopped. */
function saveAlbumKeys(deps: PhoneDeps, options: SaveKeysOptions) {
  const file = stateFilePath(deps);
  const parsed: { folders: SavedFolder[] } = JSON.parse(deps.fs.readFileSync(file, "utf8"));
  const folder = required(
    parsed.folders.find((f) => f.id === options.folderId),
    { what: "saved folder record" },
  );
  folder.albumKeys = options.albumKeys;
  deps.fs.writeFileSync(file, JSON.stringify(parsed));
}

/** Anna is Admin of a shared album, Nils a member. Both phones stop, optionally get `albumKeys`, and restart. */
async function restartedAlbum(albumKeys?: { id: string; key: string }[]): Promise<KeyedSession> {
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
  await joinAsMember(anna, folder.id, nils, folder.shareKey);
  const joined = required(
    (await nils.folders()).folders.find((f) => f.shareKey === folder.shareKey),
    { what: "joined folder" },
  );
  await anna.close();
  await nils.close();

  if (albumKeys) {
    saveAlbumKeys(annaDeps, { folderId: folder.id, albumKeys });
    saveAlbumKeys(nilsDeps, { folderId: joined.id, albumKeys });
  }

  const annaRestarted = restarted(annaDeps);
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
    const albumKeys = [{ id: "0123456789abcdef", key: randomBytes(32).toString("hex") }];
    const session = await restartedAlbum(albumKeys);
    expect({
      anna: savedFolder(session.annaDeps, { folderId: session.folderId }).albumKeys,
      nils: savedFolder(session.nilsDeps, { folderId: session.nilsFolderId }).albumKeys,
    }).toEqual({ anna: albumKeys, nils: albumKeys });
    expect(await syncBothWays(session)).toBe(true);
  }, 30_000);

  it("an album record without keys behaves as before", async () => {
    const session = await restartedAlbum();
    expect(savedFolder(session.annaDeps, { folderId: session.folderId }).albumKeys).toBeUndefined();
    expect(await syncBothWays(session)).toBe(true);
  }, 30_000);
});
