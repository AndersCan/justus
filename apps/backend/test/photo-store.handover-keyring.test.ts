/**
 * A handed-over album's new Admin writes `/folder.json` naming its own keyring.
 * Members who follow the handover switch their keyring to it and keep their keys;
 * a person let in after the handover gets the key from the new Admin's keyring.
 * A plain album handed over writes no keyring.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { keyringNamespace } from "../src/albums/keyring.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { fakeStoreDeps, keepsAlbumsPlain, restarted } from "./fakes/fake-store-deps.ts";

interface KeyEntry {
  id: string;
  key: string;
}

interface SavedFolder {
  id: string;
  name: string;
  shareKey?: string;
  driveKey: string;
  pending?: boolean;
  albumKeys?: unknown;
  keyring?: unknown;
  selfNs?: string;
}

interface SavedAsk {
  status?: string;
  keyring?: unknown;
}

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
  albumKeys: KeyEntry[];
}

interface AskOptions {
  hub: Hub;
  deviceName: string;
  code: string;
  owner: Store;
}

interface LetInOptions {
  admin: Store;
  folderId: string;
}

interface FolderIdOptions {
  store: Store;
  shareKey: string;
}

interface KeyringKeyOptions {
  deps: PhoneDeps;
  folderId: string;
}

interface AcceptedOptions {
  member: Member;
  shareKey: string;
  /** An encrypted album's accepted ask carries a keyring; a plain one does not. */
  encrypted: boolean;
}

interface HandOverOptions {
  admin: Store;
  folderId: string;
  memberKey: string;
}

interface OwnerOptions {
  store: Store;
  folderId: string;
}

type Hub = ReturnType<typeof createFakeHub>;
type PhoneDeps = ReturnType<typeof phoneDeps>;
type Store = ReturnType<typeof createPhotoStore>;

interface AlbumSession {
  hub: Hub;
  annaDeps: PhoneDeps;
  anna: Store;
  folderId: string;
  shareKey: string;
  code: string;
}

interface Member {
  store: Store;
  deps: PhoneDeps;
}

const KEY_1: KeyEntry = { id: "0123456789abcdef", key: randomBytes(32).toString("hex") };

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** Polls `check` until it holds or the deadline passes; resolves to whether it held. */
async function until(
  check: () => Promise<boolean> | boolean,
  options: UntilOptions = {},
): Promise<boolean> {
  const deadline = Date.now() + (options.ms ?? 20_000);
  let ok = await check();
  while (!ok && Date.now() < deadline) {
    await sleep(25);
    ok = await check();
  }
  return ok;
}

function phoneDeps(hub: Hub, options: PhoneDepsOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return fakeStoreDeps({ hub, node, deviceName: options.deviceName });
}

function stateFilePath(deps: PhoneDeps): string {
  return join(deps.storageDir, "justus.json");
}

function readState(deps: PhoneDeps): { folders: SavedFolder[]; asks?: SavedAsk[] } {
  return JSON.parse(deps.fs.readFileSync(stateFilePath(deps), "utf8"));
}

function savedFolder(deps: PhoneDeps, options: SavedFolderOptions): SavedFolder | undefined {
  return readState(deps).folders.find((folder) => folder.id === options.folderId);
}

function savedAsks(deps: PhoneDeps): SavedAsk[] {
  return readState(deps).asks ?? [];
}

/**
 * Drops the keyring that creation wrote into the album's /folder.json, so the album
 * has no keyring like one made before keys. Runs while the Admin's store is still up.
 */
async function rewriteFolderPlain(deps: PhoneDeps, hub: Hub, folderId: string): Promise<void> {
  const folder = savedFolder(deps, { folderId });
  if (!folder) throw new Error("missing saved folder record");
  const opened = await deps.drives.open(folder.driveKey, {
    timeoutMs: 10_000,
    albumKey: albumKeyFor(deps, { driveKey: folder.driveKey }),
  });
  if (opened[0]) throw opened[0];
  await opened[1].put(
    "/folder.json",
    Buffer.from(JSON.stringify({ name: folder.name, version: 1 }), "utf8"),
  );
}

/** The arguments of `rewriteFolderKeyId`. */
interface RewriteFolderKeyIdOptions {
  hub: Hub;
  folderId: string;
  key: KeyEntry;
}

/**
 * Makes the album's /folder.json name the key its saved keys start with, so the saved
 * keys and the drive agree, as on a real phone. Runs while Anna's store still holds the
 * drive open: the owner's writer rewrites `keyId` in place, keeping the other fields.
 */
async function rewriteFolderKeyId(
  deps: PhoneDeps,
  options: RewriteFolderKeyIdOptions,
): Promise<void> {
  const folder = savedFolder(deps, { folderId: options.folderId });
  if (!folder) throw new Error("missing saved folder record");
  const opened = await deps.drives.open(folder.driveKey, {
    timeoutMs: 10_000,
    albumKey: albumKeyFor(deps, { driveKey: folder.driveKey }),
  });
  if (opened[0]) throw opened[0];
  const text = await opened[1].readSmall("/folder.json", 64 * 1024);
  if (text === undefined) throw new Error("folder.json not found");
  const fields: Record<string, unknown> = JSON.parse(text);
  await opened[1].put(
    "/folder.json",
    Buffer.from(JSON.stringify({ ...fields, keyId: options.key.id }), "utf8"),
  );
}

/** Drops `albumKeys` from a folder's saved record while the phone is stopped. */
function removeAlbumKeys(deps: PhoneDeps, folderId: string): void {
  const parsed = readState(deps);
  const folder = parsed.folders.find((f) => f.id === folderId);
  if (!folder) throw new Error("missing saved folder record");
  delete folder.albumKeys;
  deps.fs.writeFileSync(stateFilePath(deps), JSON.stringify(parsed));
}

/** Writes `albumKeys` into a folder's saved record while the phone is stopped. */
function saveAlbumKeys(deps: PhoneDeps, options: SaveKeysOptions): void {
  const parsed = readState(deps);
  const folder = parsed.folders.find((f) => f.id === options.folderId);
  if (!folder) throw new Error("missing saved folder record");
  folder.albumKeys = options.albumKeys;
  deps.fs.writeFileSync(stateFilePath(deps), JSON.stringify(parsed));
}

function hasIdentityDrive(value: unknown): value is { identityDrive: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "identityDrive" in value &&
    typeof value.identityDrive === "string"
  );
}

function identityOf(store: Store): string {
  const state = store.debugState();
  if (!hasIdentityDrive(state)) throw new Error("debug state has no identityDrive");
  return state.identityDrive;
}

/** The album's id on a phone, found through its folder list by share key. */
async function folderIdOn(options: FolderIdOptions): Promise<string> {
  const folder = (await options.store.folders()).folders.find(
    (f) => f.shareKey === options.shareKey,
  );
  if (!folder) throw new Error("album missing from folder list");
  return folder.id;
}

/** The key of the keyring drive a phone holds for the album. */
async function keyringKeyOn(options: KeyringKeyOptions): Promise<string> {
  const drive = await options.deps.drives.openOwn(keyringNamespace(options.folderId));
  return drive.key;
}

/**
 * Anna creates "Trip"; if `albumKeys` is given, it is saved and she restarts. A `plain`
 * album drops the key it was created with, so it behaves as an album from before keys;
 * Anna then restarts on a phone that makes no album keys, so it stays plain.
 */
async function anAlbum(albumKeys?: KeyEntry[], plain = false): Promise<AlbumSession> {
  const hub = createFakeHub();
  const first = phoneDeps(hub, { deviceName: "Anna" });
  const anna0 = createPhotoStore(first);
  await anna0.ready();
  const created = await anna0.createFolder("Trip");
  if (created[0]) throw created[0];
  const createdFolder = created[1];
  if (!createdFolder) throw new Error("createFolder returned no folder");
  const folder = createdFolder.folder;
  const listed = (await anna0.folders()).folders[0];
  if (!listed) throw new Error("Anna lists no folder");
  const invite = listed.invite;
  if (!invite) throw new Error("listed folder has no invite");
  const code = invite.code;
  // The drive is rewritten while Anna's store still holds it open.
  if (albumKeys) {
    const [firstKey] = albumKeys;
    if (!firstKey) throw new Error("albumKeys is empty");
    await rewriteFolderKeyId(first, { hub, folderId: folder.id, key: firstKey });
  }
  if (plain) await rewriteFolderPlain(first, hub, folder.id);
  await anna0.close();

  if (albumKeys) saveAlbumKeys(first, { folderId: folder.id, albumKeys });
  if (plain) removeAlbumKeys(first, folder.id);

  const annaDeps = plain ? keepsAlbumsPlain(restarted(first)) : restarted(first);
  const anna = createPhotoStore(annaDeps);
  await anna.ready();
  return { hub, annaDeps, anna, folderId: folder.id, shareKey: folder.shareKey, code };
}

/** A fresh phone asks to join with the album's invite code, owned by `owner`. */
async function askAsPhone(options: AskOptions): Promise<Member> {
  const deps = phoneDeps(options.hub, { deviceName: options.deviceName });
  const store = createPhotoStore(deps);
  await store.ready();
  const asked = await store.ask({ code: options.code, owner: identityOf(options.owner) });
  expect(asked[0]).toBeNull();
  return { store, deps };
}

/** The Admin lets in the first pending ask; returns the asker's key for the album. */
async function letInFirstAsk(options: LetInOptions): Promise<string> {
  let requesterKey = "";
  await until(async () => {
    requesterKey = (await options.admin.requests()).requests[0]?.requesterKey ?? "";
    return requesterKey !== "";
  });
  expect(requesterKey).not.toBe("");
  const responded = await options.admin.respond(options.folderId, requesterKey, true, "member");
  expect(responded[0]).toBeNull();
  return requesterKey;
}

/**
 * An encrypted ask joins in the same session: waits (no restart) until the member's saved
 * folder record for the album has its keys.
 */
async function joinedWithKeys(options: AcceptedOptions): Promise<Member> {
  let folderId = "";
  await until(
    async () => {
      const folder = (await options.member.store.folders()).folders.find(
        (f) => f.shareKey === options.shareKey,
      );
      folderId = folder?.id ?? "";
      return (
        folderId !== "" && savedFolder(options.member.deps, { folderId })?.albumKeys !== undefined
      );
    },
    { ms: 10_000 },
  );
  expect(folderId).not.toBe("");
  return { store: options.member.store, deps: options.member.deps };
}

/**
 * Waits until the asker has joined, restarts the phone and waits until the restarted
 * phone lists the album.
 */
async function joinedAndRestarted(options: AcceptedOptions): Promise<Member> {
  const joined = await until(() =>
    readState(options.member.deps).folders.some(
      (f) => f.shareKey === options.shareKey && !f.pending,
    ),
  );
  expect(joined).toBe(true);

  await options.member.store.close();
  // A plain album's member restarts on a phone that makes no album keys.
  const deps = options.encrypted
    ? restarted(options.member.deps)
    : keepsAlbumsPlain(restarted(options.member.deps));
  const store = createPhotoStore(deps);
  await store.ready();

  let folderId = "";
  await until(
    async () => {
      const folder = (await store.folders()).folders.find((f) => f.shareKey === options.shareKey);
      folderId = folder?.id ?? "";
      if (folderId === "") return false;
      return !options.encrypted || savedFolder(deps, { folderId })?.albumKeys !== undefined;
    },
    { ms: 20_000 },
  );
  expect(folderId).not.toBe("");
  return { store, deps };
}

/** Waits until the asker has joined and returns the phone that can read the album. */
function acceptedAndRestarted(options: AcceptedOptions): Promise<Member> {
  return options.encrypted ? joinedWithKeys(options) : joinedAndRestarted(options);
}

async function closeAll(...stores: Store[]): Promise<void> {
  await Promise.all(stores.map((store) => store.close()));
}

/** The Admin hands the album to the member holding `memberKey`. */
async function handOver(options: HandOverOptions): Promise<void> {
  const handed = await options.admin.handOver(options.folderId, options.memberKey);
  expect(handed[0]).toBeNull();
}

/** Waits until this phone's folder list shows it as the album's Admin. */
function becomesCreator(options: OwnerOptions): Promise<boolean> {
  return until(async () => {
    const folder = (await options.store.folders()).folders.find((f) => f.id === options.folderId);
    return folder?.role === "creator";
  });
}

describe("a handed-over Admin's keyring", () => {
  it("existing members follow the new Admin's keyring from /folder.json", async () => {
    const session = await anAlbum([KEY_1]);
    const olaRaw = await askAsPhone({
      hub: session.hub,
      deviceName: "Ola",
      code: session.code,
      owner: session.anna,
    });
    const olaKey = await letInFirstAsk({ admin: session.anna, folderId: session.folderId });
    const ola = await acceptedAndRestarted({
      member: olaRaw,
      shareKey: session.shareKey,
      encrypted: true,
    });

    const cyRaw = await askAsPhone({
      hub: session.hub,
      deviceName: "Cy",
      code: session.code,
      owner: session.anna,
    });
    await letInFirstAsk({ admin: session.anna, folderId: session.folderId });
    const cyPhone = await acceptedAndRestarted({
      member: cyRaw,
      shareKey: session.shareKey,
      encrypted: true,
    });
    try {
      const olaFolderId = await folderIdOn({ store: ola.store, shareKey: session.shareKey });
      const cyFolderId = await folderIdOn({ store: cyPhone.store, shareKey: session.shareKey });
      expect(savedFolder(cyPhone.deps, { folderId: cyFolderId })?.albumKeys).toEqual([KEY_1]);

      await handOver({ admin: session.anna, folderId: session.folderId, memberKey: olaKey });
      const olaKeyring = await keyringKeyOn({ deps: ola.deps, folderId: olaFolderId });

      const followed = await until(
        () => savedFolder(cyPhone.deps, { folderId: cyFolderId })?.keyring === olaKeyring,
      );
      expect(followed).toBe(true);
      expect(savedFolder(cyPhone.deps, { folderId: cyFolderId })).toMatchObject({
        keyring: olaKeyring,
        albumKeys: [KEY_1],
      });
    } finally {
      await closeAll(session.anna, ola.store, cyPhone.store);
    }
  }, 60_000);

  it("a person let in after the handover gets the key from the new Admin's keyring", async () => {
    const session = await anAlbum([KEY_1]);
    const olaRaw = await askAsPhone({
      hub: session.hub,
      deviceName: "Ola",
      code: session.code,
      owner: session.anna,
    });
    const olaKey = await letInFirstAsk({ admin: session.anna, folderId: session.folderId });
    const ola = await acceptedAndRestarted({
      member: olaRaw,
      shareKey: session.shareKey,
      encrypted: true,
    });
    const olaFolderId = await folderIdOn({ store: ola.store, shareKey: session.shareKey });

    await handOver({ admin: session.anna, folderId: session.folderId, memberKey: olaKey });
    await becomesCreator({ store: ola.store, folderId: olaFolderId });

    // The new phone asks with the album's old invite code and the old Admin's identity.
    const danRaw = await askAsPhone({
      hub: session.hub,
      deviceName: "Dan",
      code: session.code,
      owner: session.anna,
    });
    await letInFirstAsk({ admin: ola.store, folderId: olaFolderId });
    const dan = await acceptedAndRestarted({
      member: danRaw,
      shareKey: session.shareKey,
      encrypted: true,
    });
    try {
      const olaKeyring = await keyringKeyOn({ deps: ola.deps, folderId: olaFolderId });
      const danFolderId = await folderIdOn({ store: dan.store, shareKey: session.shareKey });

      const keyed = await until(
        () => savedFolder(dan.deps, { folderId: danFolderId })?.keyring === olaKeyring,
      );
      expect(keyed).toBe(true);

      const record = savedFolder(dan.deps, { folderId: danFolderId });
      expect(record?.albumKeys).toEqual([KEY_1]);
    } finally {
      await closeAll(session.anna, ola.store, dan.store);
    }
  }, 90_000);

  it("a plain album handed over writes no keyring", async () => {
    const session = await anAlbum(undefined, true);
    const olaRaw = await askAsPhone({
      hub: session.hub,
      deviceName: "Ola",
      code: session.code,
      owner: session.anna,
    });
    const olaKey = await letInFirstAsk({ admin: session.anna, folderId: session.folderId });
    const ola = await acceptedAndRestarted({
      member: olaRaw,
      shareKey: session.shareKey,
      encrypted: false,
    });
    const olaFolderId = await folderIdOn({ store: ola.store, shareKey: session.shareKey });
    try {
      await handOver({ admin: session.anna, folderId: session.folderId, memberKey: olaKey });
      await becomesCreator({ store: ola.store, folderId: olaFolderId });

      const olaSelfNs =
        savedFolder(ola.deps, { folderId: olaFolderId })?.selfNs ?? `member/${session.shareKey}`;
      const folder = await ola.deps.drives.openOwn(olaSelfNs);
      const text = await folder.readSmall("/folder.json", 64 * 1024);
      if (text === undefined) throw new Error("folder.json not found");
      expect(JSON.parse(text)).not.toHaveProperty("keyring");
    } finally {
      await closeAll(session.anna, ola.store);
    }
  }, 60_000);
});
