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

interface ReadsHeaderOptions {
  key: string;
  store: any;
}

/** Opens a drive that `store` holds and gets its whole index, which starts with the header. */
async function readsHeader(drives: HyperDriveStore, options: ReadsHeaderOptions): Promise<void> {
  const drive = await openForeign(drives, { key: options.key });
  await connectPlacedOnly(drives, options.store);
  await eventually(
    () => drive.fetchIndex({ timeoutMs: 1_000 }),
    (outcome) => outcome === "fetched",
    "the drive's index arrives",
  );
}

/** A drive from before signed manifests, which this app never made: its key is the signer's public key and its header names the files' core. */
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

  test("is known for a foreign drive after a restart, with nobody connected", async () => {
    const [ada, dir] = [await phone(), makeTmpDir("justus-placed-")];
    const own = await ada.openOwn("album");
    await own.put("/file", FILE);
    const files = await blobsTopic(await copyFrom(ada, { of: own }));
    const before = createHyperDriveStore(dir);
    await before.ready();
    const foreign = await openForeign(before, { key: own.key });
    await connectPlacedOnly(before, ada);
    await readsFile(foreign);
    await before.close();

    const ben = await phone(dir);
    // Before the drive opens: an album could list its files' core as a drive until then.
    expect(ben.driveOfCore(files)).toBe(own.key);
    const placed = placedDrives(ben);
    await openForeign(ben, { key: own.key });
    expect(ben.driveOfCore(files)).toBe(own.key);
    expect(placed).toEqual([own.key]);
  }, 30_000);

  test("is one drive, also when a list writes its key in upper case", async () => {
    const [ada, ben] = [await phone(), await phone()];
    const own = await ada.openOwn("album");
    await own.put("/file", FILE);
    const placed = placedDrives(ben);
    const shouted = await openForeign(ben, { key: own.key.toUpperCase() });
    await connectPlacedOnly(ben, ada);
    await readsFile(shouted);
    expect(await openForeign(ben, { key: own.key })).toBe(shouted);
    expect(placed).toEqual([own.key, own.key]);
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

describe("a files' core that only a drive's header names", () => {
  test("gets no drive", async () => {
    const [store, ben] = [await plainStore(), await phone()];
    const old = await oldDrive(store);
    await old.put("/file", FILE);
    const placed = placedDrives(ben);
    await readsHeader(ben, { key: hexOf(old.key), store });
    expect(ben.driveOfCore(hexOf(old.discoveryKey))).toBe(hexOf(old.key));
    expect(ben.driveOfCore(await blobsTopic(old))).toBeUndefined();
    expect(placed).toEqual([hexOf(old.key)]);
  }, 30_000);

  /** Ada's drive with a file, and somebody else's old drive on `store` whose header names Ada's files' core. */
  async function liarAgainst(ada: HyperDriveStore) {
    const store = await plainStore();
    const own = await ada.openOwn("album");
    await own.put("/file", FILE);
    const copy = await copyFrom(ada, { of: own });
    const liar = await oldDrive(store);
    await nameBlobs(liar, (await copy.getBlobs()).core.key);
    return { own, files: await blobsTopic(copy), lie: { key: hexOf(liar.key), store } };
  }

  test("gets the drive it follows from, once that one opens", async () => {
    const [ada, ben] = [await phone(), await phone()];
    const { own, files, lie } = await liarAgainst(ada);
    await readsHeader(ben, lie);
    expect(ben.driveOfCore(files)).toBeUndefined();
    const foreign = await openForeign(ben, { key: own.key });
    await connectPlacedOnly(ben, ada);
    await eventually(
      () => Promise.resolve(ben.driveOfCore(files)),
      (driveKey) => driveKey === own.key,
      "the files' core has its drive",
    );
    // The liar's drive had the core open, so it was refused on that connection; the app opens a new one then.
    await connectPlacedOnly(ben, ada);
    await readsFile(foreign);
  }, 30_000);

  test("stays with the drive it follows from when the liar's drive opens later", async () => {
    const [ada, ben] = [await phone(), await phone()];
    const { own, files, lie } = await liarAgainst(ada);
    const foreign = await openForeign(ben, { key: own.key });
    await connectPlacedOnly(ben, ada);
    await readsFile(foreign);
    await readsHeader(ben, lie);
    expect(ben.driveOfCore(files)).toBe(own.key);
  }, 30_000);
});
