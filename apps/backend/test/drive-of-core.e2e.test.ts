import Corestore from "corestore";
import Hypercore from "hypercore";
import crypto from "hypercore-crypto";
import Hyperdrive from "hyperdrive";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { eventually } from "./p2p-scenarios.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

const FILE = Buffer.from("a photo");

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function phone(dir = makeTmpDir("justus-placed-")): Promise<HyperDriveStore> {
  const drives = createHyperDriveStore(dir);
  cleanups.push(() => drives.close());
  await drives.ready();
  return drives;
}

/** A store without the app's code, for drives as another phone may have made them. */
async function plainStore(): Promise<any> {
  const store: any = new Corestore(makeTmpDir("justus-plain-"));
  cleanups.push(() => store.close());
  await store.ready();
  return store;
}

/** The two ends of one real Noise connection, open. */
async function connection(): Promise<[any, any]> {
  const [a, b] = [true, false].map((first) => Hypercore.createProtocolStream(first) as any);
  a.pipe(b).pipe(a);
  const ends = [a.noiseStream, b.noiseStream] as [any, any];
  for (const end of ends) {
    end.on("error", () => {});
    cleanups.push(() => end.destroy());
  }
  await Promise.all(ends.map((end) => end.opened));
  return ends;
}

/** Connects `drives` to `peer`; `drives` refuses every core that has no drive at the moment it is asked. */
async function connectPlacedOnly(drives: HyperDriveStore, peer: any): Promise<void> {
  const [ours, theirs] = await connection();
  drives.replicate(ours, (discoveryKey: string) => drives.driveOfCore(discoveryKey) !== undefined);
  peer.replicate(theirs);
}

function hexOf(key: Uint8Array): string {
  return Buffer.from(key).toString("hex");
}

/** The discovery key of the files' core of a drive on a plain store. */
async function blobsTopic(raw: any): Promise<string> {
  return hexOf((await raw.getBlobs()).core.discoveryKey);
}

interface CopyOptions {
  of: Drive;
  albumKey?: Buffer;
}

interface OpenForeignOptions {
  key: string;
  albumKey?: Buffer;
}

/** A plain copy of a drive of `drives`, opened by its key on another store. */
async function copyFrom(drives: HyperDriveStore, options: CopyOptions) {
  const store = await plainStore();
  const [ours, theirs] = await connection();
  drives.replicate(ours);
  store.replicate(theirs);
  return new Hyperdrive(store.session(), Buffer.from(options.of.key, "hex"), {
    encryptionKey: options.albumKey,
  });
}

function placedDrives(drives: HyperDriveStore): string[] {
  const placed: string[] = [];
  drives.onDrivePlaced((driveKey: string) => placed.push(driveKey));
  return placed;
}

async function openForeign(drives: HyperDriveStore, options: OpenForeignOptions) {
  const [error, drive] = await drives.open(options.key, {
    timeoutMs: 5_000,
    albumKey: options.albumKey,
  });
  if (error) throw error;
  return drive;
}

async function readsFile(drive: Drive): Promise<void> {
  await eventually(
    () => drive.download("/file", { timeoutMs: 1_000 }),
    (outcome) => outcome === "here",
    "the file arrives",
  );
  expect(await drive.readSmall("/file", 100)).toBe(FILE.toString());
}

/** A drive from before signed manifests: its key is the signer's public key and its header names the files' core. */
async function oldDrive(store: any): Promise<any> {
  const keyPair = crypto.keyPair();
  const index = store.get({ key: keyPair.publicKey, keyPair });
  await index.ready();
  cleanups.push(() => index.close());
  const raw = new Hyperdrive(store.session(), keyPair.publicKey);
  await raw.ready();
  expect(raw.core.core.compat).toBe(true);
  return raw;
}

/** Makes the drive's header name `blobsKey` as its files' core. */
async function nameBlobs(raw: any, blobsKey: Uint8Array): Promise<void> {
  raw.db.metadata.contentFeed = blobsKey;
  await raw.put("/file", FILE);
}

describe("the drive of a core", () => {
  test("is known for the index and the files of an own drive, also after it closed", async () => {
    const drives = await phone();
    const placed = placedDrives(drives);
    const drive = await drives.openOwn("album");
    await drive.put("/file", FILE);
    const files = await blobsTopic(await copyFrom(drives, { of: drive }));
    expect(drives.driveOfCore(drive.discoveryKey)).toBe(drive.key);
    expect(drives.driveOfCore(files)).toBe(drive.key);
    expect(placed).toEqual([drive.key, drive.key]);
    await drives.release(drive);
    expect(drives.driveOfCore(drive.discoveryKey)).toBe(drive.key);
    expect(drives.driveOfCore(files)).toBe(drive.key);
  }, 30_000);

  test("is undefined for an unknown core, and for a drive not opened in this run", async () => {
    const [drives, other] = [await phone(), await phone()];
    const foreign = await other.openOwn("album");
    expect(drives.driveOfCore(randomBytes(32).toString("hex"))).toBeUndefined();
    expect(drives.driveOfCore(foreign.discoveryKey)).toBeUndefined();
  }, 30_000);

  for (const { kind, albumKey } of [
    { kind: "plain", albumKey: undefined },
    { kind: "encrypted", albumKey: randomBytes(32) },
  ]) {
    test(`is known before the files' core opens when the header of a foreign ${kind} drive comes later`, async () => {
      const [ada, ben] = [await phone(), await phone()];
      const own = await ada.openOwn("album", { albumKey });
      await own.put("/file", FILE);
      const files = await blobsTopic(await copyFrom(ada, { of: own, albumKey }));
      const placed = placedDrives(ben);
      const foreign = await openForeign(ben, { key: own.key, albumKey });
      expect(ben.driveOfCore(own.discoveryKey)).toBe(own.key);
      expect(ben.driveOfCore(files)).toBeUndefined();
      expect(placed).toEqual([own.key]);
      await connectPlacedOnly(ben, ada);
      await readsFile(foreign);
      expect(ben.driveOfCore(files)).toBe(own.key);
      expect(placed).toEqual([own.key, own.key]);
    }, 30_000);
  }

  test("is known for an old drive, whose header names the files' core", async () => {
    const [store, ben] = [await plainStore(), await phone()];
    const old = await oldDrive(store);
    await old.put("/file", FILE);
    const foreign = await openForeign(ben, { key: hexOf(old.key) });
    await connectPlacedOnly(ben, store);
    await readsFile(foreign);
    expect(ben.driveOfCore(await blobsTopic(old))).toBe(hexOf(old.key));
  }, 30_000);

  test("is known for an own old drive, with and without a header", async () => {
    const dir = makeTmpDir("justus-old-own-");
    const store: any = new Corestore(dir);
    const files = [];
    for (const name of ["empty", "filled"]) {
      const namespace = store.namespace(name);
      // Drives made before manifests had versions: the files' key does not follow from the signers.
      namespace.manifestVersion = 0;
      const raw = new Hyperdrive(namespace);
      if (name === "filled") await raw.put("/file", FILE);
      files.push(await blobsTopic(raw));
      expect(Hyperdrive.getContentKey(raw.core)).toBeNull();
      await raw.close();
    }
    await store.close();

    const drives = await phone(dir);
    const [empty, filled] = [await drives.openOwn("empty"), await drives.openOwn("filled")];
    expect(files.map(drives.driveOfCore)).toEqual([empty.key, filled.key]);
  }, 30_000);
});

describe("a header that names a core of somebody else's drive", () => {
  test("gets nothing when the core is worked out for the other drive, whichever opened first", async () => {
    const [ada, store, ben] = [await phone(), await plainStore(), await phone()];
    const own = await ada.openOwn("album");
    await own.put("/file", FILE);
    const copy = await copyFrom(ada, { of: own });
    const files = await blobsTopic(copy);
    const liar = await oldDrive(store);
    await nameBlobs(liar, (await copy.getBlobs()).core.key);

    const lying = await openForeign(ben, { key: hexOf(liar.key) });
    await connectPlacedOnly(ben, store);
    await eventually(
      () => Promise.resolve(ben.driveOfCore(files)),
      (driveKey) => driveKey === lying.key,
      "the only claim stands",
    );
    const foreign = await openForeign(ben, { key: own.key });
    await connectPlacedOnly(ben, ada);
    await readsFile(foreign);
    expect(ben.driveOfCore(files)).toBe(own.key);
  }, 30_000);

  test("leaves the core without a drive when both drives are old", async () => {
    const [store, ben] = [await plainStore(), await phone()];
    const [honest, liar] = [await oldDrive(store), await oldDrive(store)];
    await honest.put("/file", FILE);
    const files = await blobsTopic(honest);
    await nameBlobs(liar, (await honest.getBlobs()).core.key);
    const placed = placedDrives(ben);
    await openForeign(ben, { key: hexOf(honest.key) });
    await connectPlacedOnly(ben, store);
    await eventually(
      () => Promise.resolve(ben.driveOfCore(files)),
      (driveKey) => driveKey === hexOf(honest.key),
      "the honest drive has its files",
    );
    placed.length = 0;
    await openForeign(ben, { key: hexOf(liar.key) });
    await eventually(
      () => Promise.resolve(placed.length),
      (count) => count === 3,
      "both drives are told about",
    );
    expect(ben.driveOfCore(files)).toBeUndefined();
    expect(placed).toEqual([hexOf(liar.key), hexOf(honest.key), hexOf(liar.key)]);
  }, 30_000);
});
