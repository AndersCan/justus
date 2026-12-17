import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import {
  deleteKeyEntry,
  hasKeyEntry,
  keyringNamespace,
  listKeyringFiles,
  readKeyEntry,
  type RotatedKeyring,
  rotateKeyring,
  writeFolderKeyring,
  writeKeyEntry,
} from "./keyring.ts";
import { type AlbumKey, parseFolderKeyring } from "../membership/records.ts";
import type { Drive, DriveStore, OpenResult } from "../ports/drive-store.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  type FakeHub,
  type FakeNode,
  setFakeNodeConnected,
} from "../../test/fakes/fake-world.ts";

type Phone = { node: FakeNode; drives: DriveStore };

interface PhoneOptions {
  connected?: boolean;
}

function phone(hub: FakeHub, options: PhoneOptions = {}): Phone {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: options.connected ?? true });
  return { node, drives: createFakeDriveStore({ hub, node }) };
}

/** Unwraps an OpenResult, throwing its error so a failed setup step stops the test. */
function must<T>(result: OpenResult<T>): T {
  if (result[0] !== null) throw result[0];
  return result[1];
}

/** An OpenResult as a plain object: `error` is the message, `value` the value, absent ones undefined. */
function outcomeOf<T>(result: OpenResult<T>): { error: string | undefined; value: T | undefined } {
  return { error: result[0]?.message, value: result[1] ?? undefined };
}

async function identityOf(peer: Phone): Promise<string> {
  return (await peer.drives.openOwn()).key;
}

async function xwingOf(peer: Phone): Promise<string> {
  return must(await peer.drives.xwingPublicKey());
}

function newKey(): AlbumKey {
  return { id: randomBytes(8).toString("hex"), key: randomBytes(32).toString("hex") };
}

function entryPath(identity: string): string {
  return `/keys/${identity}`;
}

interface EntryAdOptions {
  identity: string;
}

/** The associated data a valid entry is sealed with. */
function entryAd(keyringKey: string, options: EntryAdOptions): Buffer {
  return Buffer.concat([
    Buffer.from("justus-albumkey/v1", "utf8"),
    Buffer.from(keyringKey, "hex"),
    Buffer.from(options.identity, "hex"),
  ]);
}

interface PutSealedOptions {
  sealer: DriveStore;
  keyring: Drive;
  xwingKey: string;
  identity: string;
  plain: Uint8Array;
  associatedData: Uint8Array;
}

/** Seals `plain` to `xwingKey` with `associatedData` and stores the hex as the entry of `identity`. */
async function putSealed(options: PutSealedOptions): Promise<void> {
  const sealedHex = must(
    options.sealer.xwingSealFor(options.xwingKey, {
      plain: options.plain,
      associatedData: options.associatedData,
    }),
  );
  await options.keyring.put(entryPath(options.identity), Buffer.from(sealedHex, "utf8"));
}

/** The error message of a failed result. Fails the test when the result holds a value instead. */
function errorMessageOf<T>(result: OpenResult<T>): string {
  const { error, value } = outcomeOf(result);
  expect(value).toBeUndefined();
  if (error === undefined) throw new Error("expected an error, got a value");
  return error;
}

describe("album keyring", () => {
  it("round trip: the member opens the keyring by key and reads her keys in order", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const bea = phone(hub);
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));
    const beaId = await identityOf(bea);
    const keys = [newKey(), newKey(), newKey()];

    const written = await writeKeyEntry(
      { keyring, drives: admin.drives },
      { identity: beaId, xwingKey: await xwingOf(bea), keys },
    );
    expect(outcomeOf(written)).toEqual({ error: undefined, value: undefined });

    const beaKeyring = must(await bea.drives.open(keyring.key, { timeoutMs: 500 }));
    const read = await readKeyEntry(
      { keyring: beaKeyring, drives: bea.drives },
      { identity: beaId, timeoutMs: 500 },
    );
    expect(outcomeOf(read)).toEqual({ value: keys });
  });

  it("offline member reads her keys from a third peer's copy of the keyring", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const bea = phone(hub, { connected: false });
    const cal = phone(hub);
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));
    const beaId = await identityOf(bea);
    const keys = [newKey(), newKey()];

    const written = await writeKeyEntry(
      { keyring, drives: admin.drives },
      { identity: beaId, xwingKey: await xwingOf(bea), keys },
    );
    expect(outcomeOf(written)).toEqual({ error: undefined, value: undefined });

    // Cal takes the copy while the admin is still connected.
    must(await cal.drives.open(keyring.key, { timeoutMs: 500 }));

    setFakeNodeConnected({ hub, node: admin.node, connected: false });
    setFakeNodeConnected({ hub, node: bea.node, connected: true });

    const beaKeyring = must(await bea.drives.open(keyring.key, { timeoutMs: 500 }));
    const read = await readKeyEntry(
      { keyring: beaKeyring, drives: bea.drives },
      { identity: beaId, timeoutMs: 500 },
    );
    expect(outcomeOf(read)).toEqual({ value: keys });
  });

  it("another recipient's entry gives an error, never keys", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const bea = phone(hub);
    const cal = phone(hub);
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));
    const beaId = await identityOf(bea);

    await writeKeyEntry(
      { keyring, drives: admin.drives },
      { identity: beaId, xwingKey: await xwingOf(bea), keys: [newKey()] },
    );
    const calKeyring = must(await cal.drives.open(keyring.key, { timeoutMs: 500 }));

    const read = await readKeyEntry(
      { keyring: calKeyring, drives: cal.drives },
      { identity: beaId, timeoutMs: 500 },
    );
    expect(errorMessageOf(read)).toBe("keyring entry does not open");
  });

  it("wrong associated data, or an entry copied from another keyring, gives an error", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const bea = phone(hub);
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));
    const beaId = await identityOf(bea);
    const beaX = await xwingOf(bea);
    const plain = Buffer.from(JSON.stringify({ v: 1, keys: [newKey()] }), "utf8");

    await putSealed({
      sealer: admin.drives,
      keyring,
      xwingKey: beaX,
      identity: beaId,
      plain,
      associatedData: Buffer.from("some other bytes", "utf8"),
    });
    const wrongAd = await readKeyEntry(
      { keyring, drives: bea.drives },
      { identity: beaId, timeoutMs: 500 },
    );
    const message = errorMessageOf(wrongAd);
    expect(message).toBe("keyring entry does not open");

    // A valid entry in keyring 1, copied byte for byte into keyring 2.
    const keys = [newKey()];
    must(
      await writeKeyEntry(
        { keyring, drives: admin.drives },
        { identity: beaId, xwingKey: beaX, keys },
      ),
    );
    expect(
      outcomeOf(
        await readKeyEntry({ keyring, drives: bea.drives }, { identity: beaId, timeoutMs: 500 }),
      ),
    ).toEqual({ value: keys });
    const copiedText = await keyring.readSmall(entryPath(beaId), 64 * 1024);
    if (typeof copiedText !== "string") throw new Error("keyring has no entry to copy");
    const keyring2 = await admin.drives.openOwn(keyringNamespace("album2"));
    await keyring2.put(entryPath(beaId), Buffer.from(copiedText, "utf8"));

    const copied = await readKeyEntry(
      { keyring: keyring2, drives: bea.drives },
      { identity: beaId, timeoutMs: 500 },
    );
    errorMessageOf(copied);
  });

  it("no entry yet gives no keys and no error", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const bea = phone(hub);
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));
    const beaId = await identityOf(bea);

    const read = await readKeyEntry(
      { keyring, drives: bea.drives },
      { identity: beaId, timeoutMs: 500 },
    );
    expect(outcomeOf(read)).toEqual({ error: undefined, value: undefined });
  });

  it("entry text that is not hex gives 'keyring entry does not open' and no text in the message", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const bea = phone(hub);
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));
    const beaId = await identityOf(bea);
    const notHex = "this is not hex, odd text";
    await keyring.put(entryPath(beaId), Buffer.from(notHex, "utf8"));

    const read = await readKeyEntry(
      { keyring, drives: bea.drives },
      { identity: beaId, timeoutMs: 500 },
    );
    // Exact equality also rules out any of the entry text in the message.
    expect(errorMessageOf(read)).toBe("keyring entry does not open");
  });

  it("parses only after the entry opens: bad plain text, bad version, bad keys", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const bea = phone(hub);
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));
    const beaId = await identityOf(bea);
    const beaX = await xwingOf(bea);
    const associatedData = entryAd(keyring.key, { identity: beaId });
    function seal(plain: Uint8Array): Promise<void> {
      return putSealed({
        sealer: admin.drives,
        keyring,
        xwingKey: beaX,
        identity: beaId,
        plain,
        associatedData,
      });
    }
    function read() {
      return readKeyEntry({ keyring, drives: bea.drives }, { identity: beaId, timeoutMs: 500 });
    }

    await seal(Buffer.from("not json at all", "utf8"));
    errorMessageOf(await read());

    await seal(Buffer.from(JSON.stringify({ v: 2, keys: [newKey()] }), "utf8"));
    errorMessageOf(await read());

    const twelve = Array.from({ length: 12 }, () => newKey());
    await seal(Buffer.from(JSON.stringify({ v: 1, keys: twelve }), "utf8"));
    expect(outcomeOf(await read())).toEqual({ value: twelve.slice(0, 10) });

    const good1 = newKey();
    const good2 = newKey();
    const mixed = [
      good1,
      { id: newKey().id, key: randomBytes(31).toString("hex") },
      { id: "not-an-id", key: newKey().key },
      good2,
    ];
    await seal(Buffer.from(JSON.stringify({ v: 1, keys: mixed }), "utf8"));
    expect(outcomeOf(await read())).toEqual({ value: [good1, good2] });

    const allBad = [
      { id: "not-an-id", key: newKey().key },
      { id: newKey().id, key: randomBytes(31).toString("hex") },
    ];
    await seal(Buffer.from(JSON.stringify({ v: 1, keys: allBad }), "utf8"));
    errorMessageOf(await read());
  });

  it("writeKeyEntry writes nothing for bad input and keeps at most ten keys", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const bea = phone(hub);
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));
    const beaId = await identityOf(bea);
    const beaX = await xwingOf(bea);
    const versionBefore = keyring.version();

    const badIdentity = await writeKeyEntry(
      { keyring, drives: admin.drives },
      { identity: "../x", xwingKey: beaX, keys: [newKey()] },
    );
    errorMessageOf(badIdentity);
    expect(await keyring.readSmall("/keys/../x", 1024)).toBeUndefined();
    expect(await hasKeyEntry(keyring, { identity: "../x" })).toBe(false);
    expect(keyring.version()).toBe(versionBefore);

    const noKeys = await writeKeyEntry(
      { keyring, drives: admin.drives },
      { identity: beaId, xwingKey: beaX, keys: [] },
    );
    errorMessageOf(noKeys);
    const invalidKeys = await writeKeyEntry(
      { keyring, drives: admin.drives },
      { identity: beaId, xwingKey: beaX, keys: [{ id: "bad", key: "x" }] },
    );
    errorMessageOf(invalidKeys);
    expect(keyring.version()).toBe(versionBefore);
    expect(await hasKeyEntry(keyring, { identity: beaId })).toBe(false);

    const badXwing = await writeKeyEntry(
      { keyring, drives: admin.drives },
      { identity: beaId, xwingKey: "abcd", keys: [newKey()] },
    );
    errorMessageOf(badXwing);
    expect(keyring.version()).toBe(versionBefore);
    expect(await hasKeyEntry(keyring, { identity: beaId })).toBe(false);

    const twelve = Array.from({ length: 12 }, () => newKey());
    must(
      await writeKeyEntry(
        { keyring, drives: admin.drives },
        { identity: beaId, xwingKey: beaX, keys: twelve },
      ),
    );
    const read = await readKeyEntry(
      { keyring, drives: bea.drives },
      { identity: beaId, timeoutMs: 500 },
    );
    expect(outcomeOf(read)).toEqual({ value: twelve.slice(0, 10) });
  });

  it("hasKeyEntry and deleteKeyEntry follow the entry", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const bea = phone(hub);
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));
    const beaId = await identityOf(bea);
    const beaX = await xwingOf(bea);

    expect(await hasKeyEntry(keyring, { identity: beaId })).toBe(false);
    must(
      await writeKeyEntry(
        { keyring, drives: admin.drives },
        { identity: beaId, xwingKey: beaX, keys: [newKey()] },
      ),
    );
    expect(await hasKeyEntry(keyring, { identity: beaId })).toBe(true);

    expect(outcomeOf(await deleteKeyEntry(keyring, { identity: beaId }))).toEqual({
      error: undefined,
      value: undefined,
    });
    expect(await hasKeyEntry(keyring, { identity: beaId })).toBe(false);
    const read = await readKeyEntry(
      { keyring, drives: bea.drives },
      { identity: beaId, timeoutMs: 500 },
    );
    expect(outcomeOf(read)).toEqual({ error: undefined, value: undefined });

    errorMessageOf(await deleteKeyEntry(keyring, { identity: "bad identity" }));
  });

  it("keyringNamespace prefixes the album id", () => {
    expect(keyringNamespace("abc")).toBe("keyring/abc");
  });

  it("writeFolderKeyring names the Admin's keyring in /folder.json, which members parse", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const folder = await admin.drives.openOwn("folder/album1");
    const keyring = await admin.drives.openOwn(keyringNamespace("album1"));

    const written = await writeFolderKeyring(folder, {
      name: "Summer",
      keyring: Promise.resolve(keyring),
    });
    expect(outcomeOf(written)).toEqual({ error: undefined, value: undefined });

    const text = await folder.readSmall("/folder.json", 4096);
    expect(text).toBeDefined();
    expect(JSON.parse(text ?? "")).toEqual({ version: 1, name: "Summer", keyring: keyring.key });
    expect(parseFolderKeyring(text)).toBe(keyring.key);
  });

  it("writeFolderKeyring keeps other /folder.json fields and skips the write when the keyring is already named", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const folder = await admin.drives.openOwn("folder/album3");
    const keyring = await admin.drives.openOwn(keyringNamespace("album3"));
    await folder.put(
      "/folder.json",
      Buffer.from(JSON.stringify({ version: 1, name: "Old", extra: 7 })),
    );

    expect(
      outcomeOf(
        await writeFolderKeyring(folder, { name: "Summer", keyring: Promise.resolve(keyring) }),
      ).error,
    ).toBeUndefined();
    expect(JSON.parse((await folder.readSmall("/folder.json", 4096)) ?? "")).toEqual({
      version: 1,
      name: "Old",
      extra: 7,
      keyring: keyring.key,
    });

    const version = folder.version();
    await writeFolderKeyring(folder, { name: "Summer", keyring: Promise.resolve(keyring) });
    expect(folder.version()).toBe(version);
  });

  it("writeFolderKeyring leaves /folder.json alone when the keyring cannot be opened", async () => {
    const hub = createFakeHub();
    const admin = phone(hub);
    const folder = await admin.drives.openOwn("folder/album2");
    const before = await folder.readSmall("/folder.json", 4096);

    const written = await writeFolderKeyring(folder, {
      name: "Summer",
      keyring: Promise.reject(new Error("unreachable")),
    });
    expect(outcomeOf(written).error).toBe("folder keyring: write failed: unreachable");
    expect(await folder.readSmall("/folder.json", 4096)).toEqual(before);
  });
});

interface RotationSetup {
  admin: Phone;
  benPhone: Phone;
  cyPhone: Phone;
  diPhone: Phone;
  keyring: Drive;
  benId: string;
  cyId: string;
  diId: string;
  cyXwing: string;
  keyA: AlbumKey;
  keyB: AlbumKey;
}

/**
 * The starting point of a rotation: an admin with the album keyring, three members (Ben, Cy, Di)
 * whose entries are sealed with key A, and the two album keys A and B for the rotation to use.
 */
async function rotationSetup(): Promise<RotationSetup> {
  const hub = createFakeHub();
  const admin = phone(hub);
  const benPhone = phone(hub);
  const cyPhone = phone(hub);
  const diPhone = phone(hub);
  const keyring = await admin.drives.openOwn("keyring/a1");
  const keyA = newKey();
  const keyB = newKey();
  const benId = await identityOf(benPhone);
  const cyId = await identityOf(cyPhone);
  const diId = await identityOf(diPhone);
  const cyXwing = await xwingOf(cyPhone);
  const members = [
    { identity: benId, xwingKey: await xwingOf(benPhone) },
    { identity: cyId, xwingKey: cyXwing },
    { identity: diId, xwingKey: await xwingOf(diPhone) },
  ];
  await Promise.all(
    members.map((member) =>
      writeKeyEntry(
        { keyring, drives: admin.drives },
        { identity: member.identity, xwingKey: member.xwingKey, keys: [keyA] },
      ).then(must),
    ),
  );
  return {
    admin,
    benPhone,
    cyPhone,
    diPhone,
    keyring,
    benId,
    cyId,
    diId,
    cyXwing,
    keyA,
    keyB,
  };
}

describe("rotateKeyring", () => {
  it("seals the new keys for people who stay, deletes the removed person's entry and keeps the rest", async () => {
    const { admin, cyPhone, diPhone, keyring, benId, cyId, diId, cyXwing, keyA, keyB } =
      await rotationSetup();

    const rotated = await rotateKeyring(
      { keyring, drives: admin.drives },
      {
        keys: [keyB, keyA],
        staying: new Map([
          [cyId, cyXwing],
          [diId, undefined],
        ]),
        removed: new Set([benId]),
      },
    );
    expect(must(rotated)).toEqual({ resealed: [cyId], deleted: [benId], kept: [diId] });

    const cyRead = await readKeyEntry(
      { keyring, drives: cyPhone.drives },
      { identity: cyId, timeoutMs: 500 },
    );
    expect(outcomeOf(cyRead)).toEqual({ error: undefined, value: [keyB, keyA] });
    const diRead = await readKeyEntry(
      { keyring, drives: diPhone.drives },
      { identity: diId, timeoutMs: 500 },
    );
    expect(outcomeOf(diRead)).toEqual({ error: undefined, value: [keyA] });
    expect(await hasKeyEntry(keyring, { identity: benId })).toBe(false);
  });

  it("the removed phone gets no entry and never the new key", async () => {
    const { admin, benPhone, keyring, benId, cyId, cyXwing, keyA, keyB, diId } =
      await rotationSetup();
    must(
      await rotateKeyring(
        { keyring, drives: admin.drives },
        {
          keys: [keyB, keyA],
          staying: new Map([
            [cyId, cyXwing],
            [diId, undefined],
          ]),
          removed: new Set([benId]),
        },
      ),
    );

    const benKeyring = must(await benPhone.drives.open(keyring.key, { timeoutMs: 500 }));
    const own = await readKeyEntry(
      { keyring: benKeyring, drives: benPhone.drives },
      { identity: benId, timeoutMs: 500 },
    );
    expect(outcomeOf(own)).toEqual({ error: undefined, value: undefined });

    const other = await readKeyEntry(
      { keyring: benKeyring, drives: benPhone.drives },
      { identity: cyId, timeoutMs: 500 },
    );
    expect(errorMessageOf(other)).toBe("keyring entry does not open");
  });

  it("an entry of someone neither staying nor removed keeps its old keys", async () => {
    const { admin, cyPhone, keyring, benId, cyId, diId, keyA, keyB } = await rotationSetup();

    const rotated: OpenResult<RotatedKeyring> = await rotateKeyring(
      { keyring, drives: admin.drives },
      { keys: [keyB, keyA], staying: new Map(), removed: new Set() },
    );
    const rotation = must(rotated);
    expect({
      ...rotation,
      kept: [...rotation.kept].sort((left, right) => left.localeCompare(right)),
    }).toEqual({
      resealed: [],
      deleted: [],
      kept: [benId, cyId, diId].sort(),
    });

    const cyRead = await readKeyEntry(
      { keyring, drives: cyPhone.drives },
      { identity: cyId, timeoutMs: 500 },
    );
    expect(outcomeOf(cyRead)).toEqual({ error: undefined, value: [keyA] });
  });

  it("no keys touch nothing", async () => {
    const { admin, keyring, benId, cyId, diId, cyXwing } = await rotationSetup();

    const rotated = await rotateKeyring(
      { keyring, drives: admin.drives },
      { keys: [], staying: new Map([[cyId, cyXwing]]), removed: new Set([benId]) },
    );
    expect(errorMessageOf(rotated)).toBe("keyring rotation: no album keys");

    expect(await hasKeyEntry(keyring, { identity: benId })).toBe(true);
    expect(await hasKeyEntry(keyring, { identity: cyId })).toBe(true);
    expect(await hasKeyEntry(keyring, { identity: diId })).toBe(true);
  });

  it("an entry whose seal fails keeps its old keys", async () => {
    const { admin, cyPhone, keyring, benId, cyId, diId, keyA, keyB } = await rotationSetup();

    const rotated: OpenResult<RotatedKeyring> = await rotateKeyring(
      { keyring, drives: admin.drives },
      { keys: [keyB, keyA], staying: new Map([[cyId, "zz"]]), removed: new Set() },
    );
    const rotation = must(rotated);
    expect({
      ...rotation,
      kept: [...rotation.kept].sort((left, right) => left.localeCompare(right)),
    }).toEqual({
      resealed: [],
      deleted: [],
      kept: [benId, cyId, diId].sort(),
    });

    const cyRead = await readKeyEntry(
      { keyring, drives: cyPhone.drives },
      { identity: cyId, timeoutMs: 500 },
    );
    expect(outcomeOf(cyRead)).toEqual({ error: undefined, value: [keyA] });
  });

  it("a failed delete is an error that carries no key", async () => {
    const { admin, keyring, benId, cyId, diId, keyA, keyB } = await rotationSetup();
    const realDel = keyring.del.bind(keyring);
    // Only Ben's delete fails; the wrapper keeps every other Drive member bound to the real drive.
    const failing: Drive = Object.assign(Object.create(keyring), {
      del: (path: string) =>
        path === `/keys/${benId}` ? Promise.reject(new Error("disk")) : realDel(path),
    });

    const rotated = await rotateKeyring(
      { keyring: failing, drives: admin.drives },
      { keys: [keyB, keyA], staying: new Map(), removed: new Set([benId]) },
    );
    // The exact message names one entry and carries no key material, so it is asserted in full.
    expect(errorMessageOf(rotated)).toBe("keyring rotation: 1 entries could not be deleted");

    expect(await hasKeyEntry(keyring, { identity: benId })).toBe(true);
    expect(await hasKeyEntry(keyring, { identity: cyId })).toBe(true);
    expect(await hasKeyEntry(keyring, { identity: diId })).toBe(true);
  });

  it("matches identities in any case", async () => {
    const { admin, cyPhone, keyring, benId, cyId, diId, cyXwing, keyA, keyB } =
      await rotationSetup();

    const rotated = await rotateKeyring(
      { keyring, drives: admin.drives },
      {
        keys: [keyB, keyA],
        staying: new Map([[cyId.toUpperCase(), cyXwing]]),
        removed: new Set([benId.toUpperCase()]),
      },
    );
    expect(must(rotated)).toEqual({ resealed: [cyId], deleted: [benId], kept: [diId] });
    const cyRead = await readKeyEntry(
      { keyring, drives: cyPhone.drives },
      { identity: cyId, timeoutMs: 500 },
    );
    expect(outcomeOf(cyRead)).toEqual({ error: undefined, value: [keyB, keyA] });
  });
});

describe("listKeyringFiles", () => {
  /** A keyring drive whose `/keys/` holds the given files. */
  function keyringWith(files: Record<string, Uint8Array>): Pick<Drive, "list" | "readBytes"> {
    return {
      async *list(dir: string) {
        for (const path of Object.keys(files)) {
          if (path.startsWith(dir)) yield { path, size: files[path].length, metadata: {} };
        }
      },
      readBytes: (path: string) => Promise.resolve(files[path]),
    };
  }

  it("reports each entry's size and flags only a plain key list", async () => {
    const plain = Buffer.from(JSON.stringify({ v: 1, keys: [] }), "utf8");
    const sealed = randomBytes(120);
    const listing = await listKeyringFiles(
      keyringWith({ "/keys/aa": sealed, "/keys/bb": new Uint8Array(plain) }),
    );
    expect(listing.listError).toBeUndefined();
    expect(listing.entries).toEqual([
      { path: "/keys/aa", bytes: 120, readsAsPlainKeys: false },
      { path: "/keys/bb", bytes: plain.length, readsAsPlainKeys: true },
    ]);
  });

  it("names the failure when the drive cannot be listed", async () => {
    const broken = {
      // eslint-disable-next-line require-yield
      async *list() {
        throw new Error("block missing");
      },
      readBytes: () => Promise.resolve(undefined),
    };
    expect((await listKeyringFiles(broken)).listError).toBe("keyring: cannot list the entries");
  });
});
