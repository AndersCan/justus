/**
 * A peer asks for a drive by its discovery key while this store purges it. Opening a core during its
 * delete makes hypercore throw where nobody catches it, so no ask may open one until the purge ends.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import Hypercore from "hypercore";
import crypto from "hypercore-crypto";
import Hyperdrive from "hyperdrive";
import { expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { trackTmpPath } from "./tmp-dirs.ts";

type Stream = { pipe(to: Stream): Stream; destroy(): void };
type Ask = (discoveryKey: Uint8Array) => Promise<void>;
type Core = { discoveryKey: Buffer; close(): Promise<void> };
type GetOptions = { discoveryKey?: Buffer };
type StreamOptions = { ondiscoverykey: Ask };
type PurgeOptions = { driveKey: string };
type HeaderOptions = { wait?: boolean };
type RawDrive = {
  discoveryKey: Buffer;
  blobs?: { core: Core };
  once(event: "blobs", listener: () => void): void;
};

const hyperdrive: {
  purge(this: RawDrive): Promise<void>;
  _openBlobsFromHeader(this: RawDrive, options?: HeaderOptions): Promise<boolean>;
} = Hyperdrive.prototype;
const corestore: { get(options: GetOptions): Core } = Corestore.prototype;
const realPurge = hyperdrive.purge;
const realOpenBlobs = hyperdrive._openBlobsFromHeader;
const realGet = corestore.get;
const realCreateStream = Hypercore.createProtocolStream;

function restoreAll(): void {
  hyperdrive.purge = realPurge;
  hyperdrive._openBlobsFromHeader = realOpenBlobs;
  corestore.get = realGet;
}

function makeDir(): string {
  return trackTmpPath(mkdtempSync(join(tmpdir(), "purge-race-")));
}

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

function discoveryKeyOf(driveKey: string): Buffer {
  return crypto.discoveryKey(Buffer.from(driveKey, "hex"));
}

/** A peer that can ask `store` for a core: an ask settles once the store is done with it. */
function askingPeer(store: HyperDriveStore): { ask: Ask; conn: Stream } {
  const conn: Stream = realCreateStream.call(Hypercore, false).noiseStream;
  let ask: Ask = () => Promise.reject(new Error("the store takes no asks"));
  Hypercore.createProtocolStream = (stream: Stream, options: StreamOptions) => {
    ask = options.ondiscoverykey;
    return realCreateStream.call(Hypercore, stream, options);
  };
  try {
    store.holdAsks(conn).answer();
  } finally {
    Hypercore.createProtocolStream = realCreateStream;
  }
  return { ask, conn };
}

/** Counts the cores opened by discovery key, as only an ask does; `onOpen` gets each of them. */
function watchAsks(onOpen: (core: Core) => void = () => {}) {
  const opened: string[] = [];
  corestore.get = function (options) {
    const core = realGet.call(this, options);
    if (options.discoveryKey) {
      opened.push(options.discoveryKey.toString("hex"));
      onOpen(core);
    }
    return core;
  };
  return { timesOpened: (key: Buffer) => opened.filter((k) => k === key.toString("hex")).length };
}

/** Holds each ask at its end, with its core open, until `release`. */
function holdAskedCores() {
  const held = gate();
  const release = gate();
  const asks = watchAsks((core) => {
    const close = core.close.bind(core);
    core.close = async () => {
      held.open();
      await release.opened;
      await close();
    };
  });
  return { ...asks, held: held.opened, release: release.open };
}

/** Purges the drive, with an ask for each of its cores made as the delete starts: how often the asks opened each core. */
async function purgeWhileAsked(store: HyperDriveStore, options: PurgeOptions): Promise<number[]> {
  const { ask, conn } = askingPeer(store);
  const asks = watchAsks();
  const asked: Buffer[] = [];
  hyperdrive.purge = async function () {
    for (const core of [this, this.blobs?.core]) {
      if (core) asked.push(core.discoveryKey);
    }
    await Promise.all([realPurge.call(this), ...asked.map(ask)]);
  };
  try {
    await store.purge(options.driveKey);
    return asked.map(asks.timesOpened);
  } finally {
    restoreAll();
    conn.destroy();
  }
}

it("an ask does not open a core of an open drive being purged", async () => {
  const store = createHyperDriveStore(makeDir());
  try {
    const drive = await store.openOwn("album/open");
    await drive.put("/photo.jpg", Buffer.alloc(2000, 1));
    expect(await purgeWhileAsked(store, { driveKey: drive.key })).toEqual([0, 0]);
  } finally {
    await store.close();
  }
}, 30_000);

it("an ask does not open a core of a stored drive being purged", async () => {
  const dir = makeDir();
  const before = createHyperDriveStore(dir);
  const drive = await before.openOwn("album/stored");
  await drive.put("/photo.jpg", Buffer.alloc(2000, 2));
  await before.close();

  const store = createHyperDriveStore(dir);
  try {
    expect(await purgeWhileAsked(store, { driveKey: drive.key })).toEqual([0, 0]);
  } finally {
    await store.close();
  }
}, 30_000);

it("a purge waits for an ask that is already opening the drive", async () => {
  const store = createHyperDriveStore(makeDir());
  const { ask, conn } = askingPeer(store);
  const asks = holdAskedCores();
  const purged: string[] = [];
  hyperdrive.purge = function () {
    purged.push(this.discoveryKey.toString("hex"));
    return realPurge.call(this);
  };
  try {
    const asked = await store.openOwn("album/asked");
    const other = await store.openOwn("album/other");
    const asking = ask(discoveryKeyOf(asked.key));
    await asks.held;

    const purging = store.purge(asked.key);
    // Started later and done: the first purge would have begun by now too.
    await store.purge(other.key);
    const otherKey = discoveryKeyOf(other.key).toString("hex");
    expect(purged).toEqual([otherKey]);

    asks.release();
    await Promise.all([asking, purging]);
    expect(purged).toEqual([otherKey, discoveryKeyOf(asked.key).toString("hex")]);
  } finally {
    asks.release();
    restoreAll();
    conn.destroy();
    await store.close();
  }
}, 30_000);

it("overlapping purges refuse asks until the last one ends", async () => {
  const store = createHyperDriveStore(makeDir());
  const { ask, conn } = askingPeer(store);
  const asks = watchAsks();
  const second = gate();
  let purges = 0;
  hyperdrive.purge = function () {
    purges++;
    return purges === 1 ? realPurge.call(this) : second.opened;
  };
  try {
    const drive = await store.openOwn("album/overlap");
    const key = discoveryKeyOf(drive.key);
    const first = store.purge(drive.key);
    const last = store.purge(drive.key);
    await first;
    await ask(key);
    expect(asks.timesOpened(key)).toBe(0);

    second.open();
    await last;
    expect(purges).toBe(2);
    await ask(key);
    expect(asks.timesOpened(key)).toBe(1);
  } finally {
    second.open();
    restoreAll();
    conn.destroy();
    await store.close();
  }
}, 30_000);

it("an ask does not open a blob core that the drive got while its purge waited", async () => {
  const owner = createHyperDriveStore(makeDir());
  const reader = createHyperDriveStore(makeDir());
  const { ask, conn } = askingPeer(reader);
  const readerEnd: Stream = Hypercore.createProtocolStream(true);
  const ownerEnd: Stream = Hypercore.createProtocolStream(false);
  const header = gate();
  const gotBlobs = gate();
  const asks = holdAskedCores();
  try {
    const shared = await owner.openOwn("album/late-header");
    await shared.put("/photo.jpg", Buffer.alloc(2000, 3));

    // The header arrives late: the look on disk finds none, the one that waits for a peer is held.
    hyperdrive._openBlobsFromHeader = async function (options) {
      if (options?.wait === false) return false;
      this.once("blobs", gotBlobs.open);
      await header.opened;
      return realOpenBlobs.call(this, options);
    };
    reader.replicate(readerEnd);
    owner.replicate(ownerEnd);
    readerEnd.pipe(ownerEnd).pipe(readerEnd);
    const [refused] = await reader.open(shared.key, { timeoutMs: 10_000 });
    expect(refused).toBeNull();

    const blobKeys: Buffer[] = [];
    hyperdrive.purge = async function () {
      if (this.blobs) blobKeys.push(this.blobs.core.discoveryKey);
      await Promise.all([realPurge.call(this), ...blobKeys.map(ask)]);
    };
    const asking = ask(discoveryKeyOf(shared.key));
    await asks.held;
    const purging = reader.purge(shared.key);
    header.open();
    await gotBlobs.opened;
    asks.release();
    await Promise.all([asking, purging]);
    expect(blobKeys.map(asks.timesOpened)).toEqual([0]);
  } finally {
    header.open();
    asks.release();
    restoreAll();
    for (const end of [conn, readerEnd, ownerEnd]) end.destroy();
    await reader.close();
    await owner.close();
  }
}, 30_000);

it("purging a drive with no blobs yet settles", async () => {
  const store = createHyperDriveStore(makeDir());
  try {
    const drive = await store.openOwn("album/empty");
    await expect(store.purge(drive.key)).resolves.toBeUndefined();
  } finally {
    await store.close();
  }
}, 30_000);
