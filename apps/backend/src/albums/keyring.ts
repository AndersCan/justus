/**
 * The album keyring: one plain drive per keyed album, with an entry per person
 * holding that album's keys sealed to the person's X-Wing key. Every function
 * returns error values instead of throwing, and no error text carries key
 * material.
 */
import type { Drive, DriveStore, OpenResult } from "../ports/drive-store";
import { type AlbumKey, isHexKey, parseAlbumKeys, parseFolderKeyring } from "../membership/records";
import { errText } from "../p2p-log.ts";

const KEYS_DIR = "/keys/";
const FOLDER_PATH = "/folder.json";
const SEAL_LABEL = "justus-albumkey/v1";
const MAX_ENTRY_BYTES = 64 * 1024;
const MAX_FOLDER_BYTES = 16 * 1024;

interface EntryDataOptions {
  identity: string;
}

interface WriteKeyEntryPorts {
  keyring: Drive;
  drives: Pick<DriveStore, "xwingSealFor">;
}

interface WriteKeyEntryOptions {
  identity: string;
  xwingKey: string;
  keys: readonly AlbumKey[];
}

interface ReadKeyEntryPorts {
  keyring: Drive;
  drives: Pick<DriveStore, "xwingOpen">;
}

interface ReadKeyEntryOptions {
  identity: string;
  timeoutMs: number;
}

interface IdentityOptions {
  identity: string;
}

/** Associated data binding an entry to its keyring drive and person: label, drive key, identity. */
function entryData(keyringKey: string, options: EntryDataOptions): Uint8Array {
  return Buffer.concat([
    Buffer.from(SEAL_LABEL, "utf8"),
    Buffer.from(keyringKey, "hex"),
    Buffer.from(options.identity, "hex"),
  ]);
}

interface SettledOptions {
  fail: (error: unknown) => Error;
}

/** Runs `run`; a synchronous throw or a rejection becomes the error value `options.fail(error)`. */
function settled<T>(run: () => T | Promise<T>, options: SettledOptions): Promise<OpenResult<T>> {
  return Promise.resolve()
    .then(run)
    .then(
      (value): OpenResult<T> => [null, value],
      (error: unknown): OpenResult<T> => [options.fail(error), null],
    );
}

function entryPath(identity: string): string {
  const lowerIdentity = identity.toLowerCase();
  return `${KEYS_DIR}${lowerIdentity}`;
}

/** The namespace of an album's keyring drive. */
export function keyringNamespace(albumId: string): string {
  return `keyring/${albumId}`;
}

/**
 * Seals the album keys to `options.xwingKey` and writes them as the entry of
 * `options.identity`. Keeps at most ten valid keys. Writes nothing when an
 * input is bad or the seal fails.
 */
export async function writeKeyEntry(
  ports: WriteKeyEntryPorts,
  options: WriteKeyEntryOptions,
): Promise<OpenResult<void>> {
  if (!isHexKey(options.identity)) {
    return [new Error("keyring entry: identity is not a drive key"), null];
  }
  const keys = parseAlbumKeys(options.keys);
  if (keys.length === 0) {
    return [new Error("keyring entry: no album keys"), null];
  }
  const plain = Buffer.from(JSON.stringify({ v: 1, keys }), "utf8");
  const sealed = await settled(
    () =>
      ports.drives.xwingSealFor(options.xwingKey, {
        plain,
        associatedData: entryData(ports.keyring.key, { identity: options.identity.toLowerCase() }),
      }),
    { fail: () => new Error("keyring entry: cannot seal to this phone") },
  );
  if (sealed[0] !== null || sealed[1][0] !== null) {
    return [new Error("keyring entry: cannot seal to this phone"), null];
  }
  const sealedHex = sealed[1][1];
  const written = await settled(
    () => ports.keyring.put(entryPath(options.identity), Buffer.from(sealedHex, "utf8")),
    { fail: (error) => new Error(`keyring entry: write failed: ${errText(error)}`) },
  );
  if (written[0] !== null) {
    return [written[0], null];
  }
  return [null, undefined];
}

/**
 * The key list of `identity`'s entry, or `undefined` when the person has no
 * entry yet. The stored text is untrusted: it is parsed only after it opens
 * with this phone's X-Wing key.
 */
export async function readKeyEntry(
  ports: ReadKeyEntryPorts,
  options: ReadKeyEntryOptions,
): Promise<OpenResult<AlbumKey[] | undefined>> {
  if (!isHexKey(options.identity)) {
    return [new Error("keyring entry: identity is not a drive key"), null];
  }
  const read = await settled(
    () =>
      ports.keyring.readSmall(entryPath(options.identity), MAX_ENTRY_BYTES, {
        timeoutMs: options.timeoutMs,
      }),
    { fail: () => new Error("keyring entry: read failed") },
  );
  if (read[0] !== null) {
    return [read[0], null];
  }
  const text = read[1];
  if (text === undefined) {
    return [null, undefined];
  }
  const isHexText = /^[0-9a-f]+$/i.test(text) && text.length % 2 === 0;
  if (!isHexText) {
    return [new Error("keyring entry does not open"), null];
  }
  const opened = await settled(
    () =>
      ports.drives.xwingOpen(text, {
        associatedData: entryData(ports.keyring.key, { identity: options.identity.toLowerCase() }),
      }),
    { fail: () => new Error("keyring entry does not open") },
  );
  if (opened[0] !== null || opened[1][0] !== null) {
    return [new Error("keyring entry does not open"), null];
  }
  const list = keyListOf(opened[1][1]);
  if (list === undefined) {
    return [new Error("keyring entry is not a key list"), null];
  }
  const keys = parseAlbumKeys(list.keys);
  if (keys.length === 0) {
    return [new Error("keyring entry holds no album keys"), null];
  }
  return [null, keys];
}

/** The `keys` field of a decrypted entry, or `undefined` when it is not a version 1 list. */
function keyListOf(opened: Uint8Array): { keys: unknown } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(opened).toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }
  if (!("v" in parsed) || parsed.v !== 1) {
    return undefined;
  }
  if (!("keys" in parsed)) {
    return undefined;
  }
  return { keys: parsed.keys };
}

/** True when `options.identity` has an entry on the keyring drive. False for a bad identity or a failed read. */
export function hasKeyEntry(keyring: Drive, options: IdentityOptions): Promise<boolean> {
  if (!isHexKey(options.identity)) {
    return Promise.resolve(false);
  }
  return settled(() => keyring.readSmall(entryPath(options.identity), MAX_ENTRY_BYTES), {
    fail: () => new Error("keyring entry: read failed"),
  }).then((read) => read[0] === null && read[1] !== undefined);
}

/** Deletes the entry of `options.identity` from the keyring drive. */
export async function deleteKeyEntry(
  keyring: Drive,
  options: IdentityOptions,
): Promise<OpenResult<void>> {
  if (!isHexKey(options.identity)) {
    return [new Error("keyring entry: identity is not a drive key"), null];
  }
  const deleted = await settled(() => keyring.del(entryPath(options.identity)), {
    fail: (error) => new Error(`keyring entry: delete failed: ${errText(error)}`),
  });
  if (deleted[0] !== null) {
    return [deleted[0], null];
  }
  return [null, undefined];
}

interface RotateKeyringPorts {
  keyring: Drive;
  drives: Pick<DriveStore, "xwingSealFor">;
}

interface RotateKeyringOptions {
  /** The album's keys after the change, newest first. */
  keys: readonly AlbumKey[];
  /** The people who stay, by identity, with their X-Wing key when this phone knows it. */
  staying: ReadonlyMap<string, string | undefined>;
  /** Identities whose entries are deleted: the person removed. */
  removed: ReadonlySet<string>;
}

/** What a rotation did, by identity, in the order the entries were listed. */
export interface RotatedKeyring {
  /** Entries of people who stay, sealed again with the new keys. */
  resealed: string[];
  /** Entries of removed people, deleted. */
  deleted: string[];
  /** Entries left with the keys they had. */
  kept: string[];
}

interface RotateEntryOptions {
  path: string;
  staying: ReadonlyMap<string, string | undefined>;
  removed: ReadonlySet<string>;
  keys: readonly AlbumKey[];
}

/** What one entry became: sealed again, deleted, left as it was, or left after its delete failed. */
interface EntryOutcome {
  identity: string;
  action: "resealed" | "deleted" | "kept" | "failed";
}

/** Deletes a removed person's entry, seals a staying person's entry again, or leaves the entry alone. */
async function rotateEntry(
  ports: RotateKeyringPorts,
  options: RotateEntryOptions,
): Promise<EntryOutcome> {
  const identity = options.path.slice(KEYS_DIR.length);
  if (!isHexKey(identity)) {
    return { identity, action: "kept" };
  }
  const lower = identity.toLowerCase();
  if (options.removed.has(lower)) {
    const deleted = await deleteKeyEntry(ports.keyring, { identity });
    return { identity, action: deleted[0] === null ? "deleted" : "failed" };
  }
  const xwingKey = options.staying.get(lower);
  if (xwingKey !== undefined) {
    const written = await writeKeyEntry(ports, { identity, xwingKey, keys: options.keys });
    if (written[0] === null) {
      return { identity, action: "resealed" };
    }
  }
  return { identity, action: "kept" };
}

/**
 * After someone is removed: the entry of each person known to stay whose X-Wing key is known is
 * sealed again with `keys`, the removed person's entry is deleted, and every other entry keeps the
 * keys it had (it is sealed afresh when that person is next accepted).
 * Errors when a removed entry cannot be deleted; no error carries key material.
 */
export async function rotateKeyring(
  ports: RotateKeyringPorts,
  options: RotateKeyringOptions,
): Promise<OpenResult<RotatedKeyring>> {
  if (parseAlbumKeys(options.keys).length === 0) {
    return [new Error("keyring rotation: no album keys"), null];
  }
  const staying = new Map<string, string | undefined>();
  for (const [identity, xwingKey] of options.staying) {
    staying.set(identity.toLowerCase(), xwingKey);
  }
  const removed = new Set<string>();
  for (const identity of options.removed) {
    removed.add(identity.toLowerCase());
  }
  const paths: string[] = [];
  const listed = await settled(
    async () => {
      for await (const entry of ports.keyring.list(KEYS_DIR, { wait: false })) {
        paths.push(entry.path);
      }
    },
    { fail: () => new Error("keyring rotation: cannot list entries") },
  );
  if (listed[0] !== null) {
    return [listed[0], null];
  }
  // Each entry is its own file, so the entries are handled together; the results keep the listing order.
  const outcomes = await Promise.all(
    paths.map((path) => rotateEntry(ports, { path, staying, removed, keys: options.keys })),
  );
  const failed = outcomes.filter((o) => o.action === "failed").length;
  if (failed > 0) {
    return [new Error(`keyring rotation: ${failed} entries could not be deleted`), null];
  }
  const byAction: Record<EntryOutcome["action"], string[]> = {
    resealed: [],
    deleted: [],
    kept: [],
    failed: [],
  };
  for (const outcome of outcomes) {
    byAction[outcome.action].push(outcome.identity);
  }
  return [null, { resealed: byAction.resealed, deleted: byAction.deleted, kept: byAction.kept }];
}

interface WriteFolderKeyringOptions {
  name: string;
  keyring: Promise<Drive>;
}

/** Writes the album's `/folder.json` naming the Admin's keyring drive, so members read their keys there. */
export async function writeFolderKeyring(
  folder: Drive,
  options: WriteFolderKeyringOptions,
): Promise<OpenResult<void>> {
  const written = await settled(
    async () => {
      const keyring = await options.keyring;
      const current = await folder.readSmall(FOLDER_PATH, MAX_FOLDER_BYTES);
      if (parseFolderKeyring(current) === keyring.key) return;
      // Other fields of /folder.json (written by earlier Admins or the app) are kept.
      const fields = parseObject(current);
      await folder.put(
        FOLDER_PATH,
        Buffer.from(
          JSON.stringify({ name: options.name, ...fields, version: 1, keyring: keyring.key }),
          "utf8",
        ),
      );
    },
    { fail: (error) => new Error(`folder keyring: write failed: ${errText(error)}`) },
  );
  return written[0] !== null ? [written[0], null] : [null, undefined];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The fields of a JSON object text, or `{}` when the text is missing, malformed or not an object. */
function parseObject(text: string | undefined): Record<string, unknown> {
  if (text === undefined) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (isPlainObject(parsed)) return parsed;
  } catch {
    // malformed: rewritten below
  }
  return {};
}

/** One entry of a keyring drive: who it is for, its size, and whether it reads as a plain key list (it must not). */
export interface KeyringFile {
  path: string;
  bytes: number;
  readsAsPlainKeys: boolean;
}

/** The entries of one keyring drive; `listError` names why the listing stopped early. */
export interface KeyringDriveListing {
  entries: KeyringFile[];
  listError?: string;
}

/** Every keyring drive this phone is Admin of, for the `/__keyring` diagnostic route. */
export interface KeyringFilesSnapshot {
  albums: ({ album: string; drive: string } & KeyringDriveListing)[];
}

/** Lists the entries under `/keys/` of `keyring` without waiting for peers. */
export async function listKeyringFiles(
  keyring: Pick<Drive, "list" | "readBytes">,
): Promise<KeyringDriveListing> {
  const entries: KeyringFile[] = [];
  const listed = await settled(
    async () => {
      for await (const entry of keyring.list(KEYS_DIR, { wait: false })) {
        const bytes = await keyring.readBytes(entry.path);
        entries.push({
          path: entry.path,
          bytes: entry.size,
          readsAsPlainKeys: bytes !== undefined && readsAsPlainKeyList(bytes),
        });
      }
    },
    { fail: () => new Error("keyring: cannot list the entries") },
  );
  const [listError] = listed;
  return listError === null ? { entries } : { entries, listError: listError.message };
}

function readsAsPlainKeyList(bytes: Uint8Array): boolean {
  return keyListOf(bytes) !== undefined;
}
