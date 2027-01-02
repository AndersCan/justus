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
import Protomux from "protomux";
import { expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { eventually } from "./p2p-scenarios.ts";
import { trackTmpPath } from "./tmp-dirs.ts";

type Stream = { pipe(to: Stream): Stream; destroy(): void };
type Ask = (discoveryKey: Uint8Array) => Promise<void>;
type Core = { discoveryKey: Buffer; close(): Promise<void> };
type GetOptions = { discoveryKey?: Buffer; name?: string };
/** Before the peer's identity is settled the store only holds its asks; after it, `replicate` ran on the connection too. */
type Stage = "before replicate" | "after holdAsks and replicate" | "after replicate alone";
type PairOptions = { id?: Uint8Array };
type Muxer = { pair(options: PairOptions, notify: Ask): void };
type Storage = { hasCore(discoveryKey: Buffer, options?: object): Promise<boolean> };
type PurgeOptions = { driveKey: string; stage: Stage };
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
const corestore: {
  get(options: GetOptions): Core;
  replicate(this: { storage: Storage }, conn: unknown): Stream;
  _openCore(discoveryKey: Buffer | undefined, options: GetOptions): unknown;
} = Corestore.prototype;
const realPurge = hyperdrive.purge;
const realOpenBlobs = hyperdrive._openBlobsFromHeader;
const realGet = corestore.get;
const realReplicate = corestore.replicate;
const realOpenCore = corestore._openCore;

const STAGES: Stage[] = [
  "before replicate",
  "after holdAsks and replicate",
  "after replicate alone",
];

function restoreAll(): void {
  hyperdrive.purge = realPurge;
  hyperdrive._openBlobsFromHeader = realOpenBlobs;
  corestore.get = realGet;
  corestore.replicate = realReplicate;
  corestore._openCore = realOpenCore;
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

/**
 * A peer that can ask `store` for a core: an ask settles once the store is done with it.
 * It goes to the handler that the connection ends up with, whoever set it.
 */
function askingPeer(
  store: HyperDriveStore,
  stage: Stage = "before replicate",
): { ask: Ask; conn: Stream } {
  const conn: Stream = Hypercore.createProtocolStream(false).noiseStream;
  const mux: Muxer = Protomux.from(conn);
  const pair = mux.pair.bind(mux);
  let handler: Ask = () => Promise.reject(new Error("the store takes no asks"));
  mux.pair = (options, notify) => {
    if (!options.id) handler = notify;
    pair(options, notify);
  };
  const held = stage === "after replicate alone" ? undefined : store.holdAsks(conn);
  if (stage !== "before replicate") store.replicate(conn);
  held?.answer();
  return { ask: (discoveryKey) => handler(discoveryKey), conn };
}

/** Counts the cores opened by discovery key, as only an ask does; `onOpen` gets each of them. */
function watchAsks(onOpen: (core: Core) => void = () => {}) {
  const opened: string[] = [];
  corestore.get = function (options) {
    const core = realGet.call(this, options);
    if (options.discoveryKey) onOpen(core);
    return core;
  };
  // Below `get`, which corestore's own handler for asks does not go through.
  corestore._openCore = function (discoveryKey, options) {
    const asked = discoveryKey ?? options.discoveryKey;
    // The store looks its own cores up by name.
    if (asked && !options.name) opened.push(asked.toString("hex"));
    return realOpenCore.call(this, discoveryKey, options);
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

/** Holds the first ask for a stored core once it was found on disk, before it is opened, until `release`. */
function holdFoundCore() {
  const held = gate();
  const release = gate();
  corestore.replicate = function (conn) {
    const { storage } = this;
    const hasCore = storage.hasCore.bind(storage);
    storage.hasCore = async (discoveryKey, options) => {
      const isStored = await hasCore(discoveryKey, options);
      held.open();
      await release.opened;
      return isStored;
    };
    return realReplicate.call(this, conn);
  };
  return { held: held.opened, release: release.open };
}

/** Joins two stores by one connection; the returned function cuts it. */
function connect(one: HyperDriveStore, other: HyperDriveStore): () => void {
  const near: Stream = Hypercore.createProtocolStream(true);
  const far: Stream = Hypercore.createProtocolStream(false);
  one.replicate(near);
  other.replicate(far);
  near.pipe(far).pipe(near);
  return () => {
    near.destroy();
    far.destroy();
  };
}

/** The first byte of the photo in someone else's drive, opened and read over the connection. */
async function readPhoto(store: HyperDriveStore, driveKey: string): Promise<number | undefined> {
  const [refused, drive] = await store.open(driveKey, { timeoutMs: 10_000 });
  if (refused) throw refused;
  return eventually<number | undefined>(
    async () => (await drive.readBytes("/photo.jpg"))?.[0],
    (byte) => byte !== undefined,
    "the photo to arrive",
    10_000,
  );
}

/** Purges the drive, with an ask for each of its cores made as the delete starts: how often the asks opened each core. */
async function purgeWhileAsked(store: HyperDriveStore, options: PurgeOptions): Promise<number[]> {
  const { ask, conn } = askingPeer(store, options.stage);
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

it.each(STAGES)(
  "an ask %s does not open a core of an open drive being purged",
  async (stage) => {
    const store = createHyperDriveStore(makeDir());
    try {
      const drive = await store.openOwn("album/open");
      await drive.put("/photo.jpg", Buffer.alloc(2000, 1));
      expect(await purgeWhileAsked(store, { driveKey: drive.key, stage })).toEqual([0, 0]);
    } finally {
      await store.close();
    }
  },
  30_000,
);

it.each(STAGES)(
  "an ask %s does not open a core of a stored drive being purged",
  async (stage) => {
    const dir = makeDir();
    const before = createHyperDriveStore(dir);
    const drive = await before.openOwn("album/stored");
    await drive.put("/photo.jpg", Buffer.alloc(2000, 2));
    await before.close();

    const store = createHyperDriveStore(dir);
    try {
      expect(await purgeWhileAsked(store, { driveKey: drive.key, stage })).toEqual([0, 0]);
    } finally {
      await store.close();
    }
  },
  30_000,
);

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

it("a purge waits for an ask after replicate that is about to open the drive", async () => {
  const dir = makeDir();
  const before = createHyperDriveStore(dir);
  const { key: askedKey } = await before.openOwn("album/asked");
  const { key: otherKey } = await before.openOwn("album/other");
  await before.close();

  const store = createHyperDriveStore(dir);
  const found = holdFoundCore();
  const { ask, conn } = askingPeer(store, "after holdAsks and replicate");
  const purged: string[] = [];
  hyperdrive.purge = function () {
    purged.push(this.discoveryKey.toString("hex"));
    return realPurge.call(this);
  };
  const asked = discoveryKeyOf(askedKey).toString("hex");
  const other = discoveryKeyOf(otherKey).toString("hex");
  const asking = ask(discoveryKeyOf(askedKey));
  try {
    await found.held;
    const purging = store.purge(askedKey);
    // Started later and done: the first purge would have begun by now too.
    await store.purge(otherKey);
    expect(purged).toEqual([other]);

    found.release();
    await Promise.all([asking, purging]);
    expect(purged).toEqual([other, asked]);
  } finally {
    found.release();
    await Promise.allSettled([asking]);
    restoreAll();
    conn.destroy();
    // A core that opened during its delete fails here too: the order above is the check.
    await store.close().catch(() => {});
  }
}, 30_000);

it("a peer gets another stored drive while a drive is being purged", async () => {
  const dir = makeDir();
  const before = createHyperDriveStore(dir);
  const { key: goneKey } = await before.openOwn("album/gone");
  const kept = await before.openOwn("album/kept");
  await kept.put("/photo.jpg", Buffer.alloc(2000, 4));
  await before.close();

  const owner = createHyperDriveStore(dir);
  const reader = createHyperDriveStore(makeDir());
  const cut = connect(reader, owner);
  const begun = gate();
  const release = gate();
  hyperdrive.purge = async function () {
    begun.open();
    await release.opened;
    await realPurge.call(this);
  };
  try {
    const purging = owner.purge(goneKey);
    await begun.opened;
    expect(await readPhoto(reader, kept.key)).toBe(4);
    release.open();
    await purging;
  } finally {
    release.open();
    restoreAll();
    cut();
    await reader.close();
    await owner.close();
  }
}, 30_000);

it("a purged drive opens again over the same connection, and is offered again", async () => {
  const owner = createHyperDriveStore(makeDir());
  const reader = createHyperDriveStore(makeDir());
  const third = createHyperDriveStore(makeDir());
  const cuts = [connect(reader, owner), connect(third, reader)];
  try {
    const shared = await owner.openOwn("album/shared");
    await shared.put("/photo.jpg", Buffer.alloc(2000, 5));
    expect(await readPhoto(reader, shared.key)).toBe(5);
    await reader.purge(shared.key);
    expect(await readPhoto(reader, shared.key)).toBe(5);
    // Only the reader is connected to the third phone.
    expect(await readPhoto(third, shared.key)).toBe(5);
  } finally {
    for (const cut of cuts) cut();
    await Promise.all([third, reader, owner].map((store) => store.close()));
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
    // Neither deletes, so the drive is still there for the last ask.
    return purges === 1 ? Promise.resolve() : second.opened;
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
