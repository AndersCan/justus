/**
 * An Admin accepting an ask into a keyed album writes the asker's entry into the
 * album's keyring drive and sends the keyring key with `accepted`. The asker
 * saves that key, joins with the album keys, and follows later entry changes.
 * A plain album is let in with no keys at all.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { hasKeyEntry, keyringNamespace, writeKeyEntry } from "../src/albums/keyring.ts";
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
  driveKey: string;
  albumKeys?: unknown;
  keyring?: unknown;
}

interface SavedAsk {
  status?: string;
  keyring?: unknown;
}

interface UntilOptions {
  ms?: number;
}

interface RequiredOptions {
  what: string;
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

interface OlaRecordOptions {
  ola: Store;
  olaDeps: PhoneDeps;
  shareKey: string;
}

interface OlaAskOptions {
  session: AlbumSession;
  olaDeps: PhoneDeps;
  ola: Store;
}

interface OlaAcceptedOptions {
  session: AlbumSession;
  olaDeps: PhoneDeps;
  ola: Store;
}

interface JoinedPhone {
  ola: Store;
  olaDeps: PhoneDeps;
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

const KEY_1: KeyEntry = { id: "0123456789abcdef", key: randomBytes(32).toString("hex") };
const KEY_2: KeyEntry = { id: "fedcba9876543210", key: randomBytes(32).toString("hex") };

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

function readState(deps: PhoneDeps): { folders: SavedFolder[]; asks?: SavedAsk[] } {
  return JSON.parse(deps.fs.readFileSync(stateFilePath(deps), "utf8"));
}

function savedFolder(deps: PhoneDeps, options: SavedFolderOptions): SavedFolder | undefined {
  return readState(deps).folders.find((folder) => folder.id === options.folderId);
}

function savedAsks(deps: PhoneDeps): SavedAsk[] {
  return readState(deps).asks ?? [];
}

/** Writes `albumKeys` into a folder's saved record while the phone is stopped. */
function saveAlbumKeys(deps: PhoneDeps, options: SaveKeysOptions) {
  const parsed = readState(deps);
  const folder = required(
    parsed.folders.find((f) => f.id === options.folderId),
    { what: "saved folder record" },
  );
  folder.albumKeys = options.albumKeys;
  deps.fs.writeFileSync(stateFilePath(deps), JSON.stringify(parsed));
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

/** Removes `albumKeys` from a folder's saved record while the phone is stopped. */
function removeAlbumKeys(deps: PhoneDeps, options: { folderId: string }) {
  const parsed = readState(deps);
  const folder = required(
    parsed.folders.find((f) => f.id === options.folderId),
    { what: "saved folder record" },
  );
  delete folder.albumKeys;
  deps.fs.writeFileSync(stateFilePath(deps), JSON.stringify(parsed));
}

function identityOf(store: Store): string {
  return (store.debugState() as { identityDrive: string }).identityDrive;
}

/**
 * Anna creates "Trip"; if `albumKeys` is given, it is saved and she restarts.
 * A `plain` album has its created keys removed before the restart, so it is an
 * album from before keys existed; Anna restarts on a phone that makes no album keys,
 * so the album stays plain.
 */
async function anAlbum(
  albumKeys?: KeyEntry[],
  options: { plain?: boolean } = {},
): Promise<AlbumSession> {
  const hub = createFakeHub();
  const first = phoneDeps(hub, { deviceName: "Anna" });
  const anna0 = createPhotoStore(first);
  await anna0.ready();
  const created = await anna0.createFolder("Trip");
  if (created[0]) throw created[0];
  const folder = required(created[1], { what: "created folder" }).folder;
  const listed = required((await anna0.folders()).folders[0], { what: "Anna's folder" });
  const code = listed.invite.code;
  if (albumKeys) {
    const [firstKey] = albumKeys;
    if (!firstKey) throw new Error("albumKeys is empty");
    await rewriteFolderKeyId(first, { hub, folderId: folder.id, key: firstKey });
  }
  await anna0.close();

  if (albumKeys) saveAlbumKeys(first, { folderId: folder.id, albumKeys });
  if (options.plain) removeAlbumKeys(first, { folderId: folder.id });

  const annaDeps = options.plain ? keepsAlbumsPlain(restarted(first)) : restarted(first);
  const anna = createPhotoStore(annaDeps);
  await anna.ready();
  return { hub, annaDeps, anna, folderId: folder.id, shareKey: folder.shareKey, code };
}

/** Anna answers the first pending ask for the album and lets it in as a Member. */
async function letInFirstAsk(session: AlbumSession): Promise<void> {
  let requesterKey = "";
  await until(async () => {
    requesterKey = (await session.anna.requests()).requests[0]?.requesterKey ?? "";
    return requesterKey !== "";
  });
  const responded = await session.anna.respond(session.folderId, requesterKey, true, "member");
  expect(responded[0]).toBeNull();
}

/** Ola, a fresh phone, asks with Anna's invite code. */
async function olaAsks(options: OlaAskOptions): Promise<void> {
  const asked = await options.ola.ask({
    code: options.session.code,
    owner: identityOf(options.session.anna),
  });
  expect(asked[0]).toBeNull();
}

/** Waits (≤10 s) until Ola's saved folder record for the album has `albumKeys`; no restart. */
async function olaJoined(options: OlaAcceptedOptions): Promise<JoinedPhone> {
  const joined = await until(
    async () =>
      (
        await olaRecord({
          ola: options.ola,
          olaDeps: options.olaDeps,
          shareKey: options.session.shareKey,
        })
      )?.albumKeys !== undefined,
    { ms: 10_000 },
  );
  expect(joined).toBe(true);
  return { ola: options.ola, olaDeps: options.olaDeps };
}

/** Ola's saved record for the album, found through her folder list. */
async function olaRecord(options: OlaRecordOptions): Promise<SavedFolder | undefined> {
  const folder = (await options.ola.folders()).folders.find((f) => f.shareKey === options.shareKey);
  if (!folder) return undefined;
  return savedFolder(options.olaDeps, { folderId: folder.id });
}

function keyringDrive(session: AlbumSession) {
  return session.annaDeps.drives.openOwn(keyringNamespace(session.folderId));
}

async function closeAll(...stores: Store[]): Promise<void> {
  await Promise.all(stores.map((store) => store.close()));
}

describe("keyed album let in through the keyring", () => {
  it("Anna's keyring drive holds Ola's entry and Ola's ask saves the keyring key", async () => {
    const session = await anAlbum([KEY_1]);
    const olaDeps = phoneDeps(session.hub, { deviceName: "Ola" });
    const ola = createPhotoStore(olaDeps);
    await ola.ready();
    try {
      await olaAsks({ session, olaDeps, ola });
      await letInFirstAsk(session);

      const olaIdentity = identityOf(ola);
      const entryWritten = await until(async () => {
        return hasKeyEntry(await keyringDrive(session), { identity: olaIdentity });
      });
      expect(entryWritten).toBe(true);

      await olaJoined({ session, olaDeps, ola });
      const drive = await keyringDrive(session);
      const record = await olaRecord({ ola, olaDeps, shareKey: session.shareKey });
      expect(record?.keyring).toBe(drive.key);
    } finally {
      await closeAll(session.anna, ola);
    }
  }, 30_000);

  it("Ola joins the keyed album with Anna's keys and the keyring", async () => {
    const session = await anAlbum([KEY_1]);
    const olaDeps = phoneDeps(session.hub, { deviceName: "Ola" });
    const ola = createPhotoStore(olaDeps);
    await ola.ready();
    try {
      await olaAsks({ session, olaDeps, ola });
      await letInFirstAsk(session);

      await olaJoined({ session, olaDeps, ola });
      const record = await olaRecord({ ola, olaDeps, shareKey: session.shareKey });
      const drive = await keyringDrive(session);
      expect({ albumKeys: record?.albumKeys, keyring: record?.keyring }).toEqual({
        albumKeys: [KEY_1],
        keyring: drive.key,
      });
    } finally {
      await closeAll(session.anna, ola);
    }
  }, 30_000);

  it("Ola's record adds a later key from Anna's entry after the key its drives use", async () => {
    const session = await anAlbum([KEY_1]);
    const olaDeps = phoneDeps(session.hub, { deviceName: "Ola" });
    const ola = createPhotoStore(olaDeps);
    await ola.ready();
    try {
      await olaAsks({ session, olaDeps, ola });
      await letInFirstAsk(session);
      await olaJoined({ session, olaDeps, ola });

      const keyring = await keyringDrive(session);
      const xwingKey = (await olaDeps.drives.xwingPublicKey())[1];
      const written = await writeKeyEntry(
        { keyring, drives: session.annaDeps.drives },
        { identity: identityOf(ola), xwingKey, keys: [KEY_2, KEY_1] },
      );
      expect(written[0]).toBeNull();

      const followed = await until(
        async () =>
          JSON.stringify(
            (await olaRecord({ ola, olaDeps, shareKey: session.shareKey }))?.albumKeys,
          ) === JSON.stringify([KEY_1, KEY_2]),
        { ms: 5_000 },
      );
      expect(followed).toBe(true);
    } finally {
      await closeAll(session.anna, ola);
    }
  }, 30_000);

  it("Ola's ask drive holds nothing until she has the album key", async () => {
    const session = await anAlbum([KEY_1]);
    const olaDeps = phoneDeps(session.hub, { deviceName: "Ola" });
    const ola = createPhotoStore(olaDeps);
    await ola.ready();
    try {
      await olaAsks({ session, olaDeps, ola });

      const askKey = await olaDeps.drives.keyOf(`ask/${session.code}`);
      const [openError, askDrive] = await session.annaDeps.drives.open(askKey, {
        timeoutMs: 2_000,
      });
      expect(openError).toBeNull();
      const entries: string[] = [];
      for await (const entry of required(askDrive, { what: "Ola's ask drive" }).list("/")) {
        entries.push(entry.path);
      }
      expect(entries).toEqual([]);
      expect(required(askDrive, { what: "Ola's ask drive" }).stats().length).toBe(0);
      await session.annaDeps.drives.release(required(askDrive, { what: "Ola's ask drive" }));

      await letInFirstAsk(session);
      await olaJoined({ session, olaDeps, ola });

      const own = await olaDeps.drives.openOwn(`ask/${session.code}`, {
        albumKey: Buffer.from(KEY_1.key, "hex"),
      });
      expect(await own.readSmall("/device.json", 64 * 1024)).toBeDefined();
    } finally {
      await closeAll(session.anna, ola);
    }
  }, 30_000);

  it("a plain album is let in with no keys and no keyring", async () => {
    const session = await anAlbum(undefined, { plain: true });
    const olaDeps = phoneDeps(session.hub, { deviceName: "Ola" });
    const ola = createPhotoStore(olaDeps);
    await ola.ready();
    try {
      await olaAsks({ session, olaDeps, ola });
      await letInFirstAsk(session);
      const joined = await until(
        async () => (await olaRecord({ ola, olaDeps, shareKey: session.shareKey })) !== undefined,
        { ms: 8_000 },
      );
      expect(joined).toBe(true);

      const record = await olaRecord({ ola, olaDeps, shareKey: session.shareKey });
      expect(record?.albumKeys).toBeUndefined();
      expect(record?.keyring).toBeUndefined();
      expect(savedAsks(olaDeps).every((ask) => ask.keyring === undefined)).toBe(true);
    } finally {
      await closeAll(session.anna, ola);
    }
  }, 30_000);
});
