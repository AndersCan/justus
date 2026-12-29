import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Hypercore from "hypercore";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";

const dirs: string[] = [];
const stores: HyperDriveStore[] = [];

afterEach(async () => {
  await Promise.allSettled(stores.splice(0).map((store) => store.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function newStore(): HyperDriveStore {
  const dir = mkdtempSync(join(tmpdir(), "bytes-late-"));
  dirs.push(dir);
  const store = createHyperDriveStore(dir);
  stores.push(store);
  return store;
}

interface ConnectOptions {
  holder: HyperDriveStore;
  reader: HyperDriveStore;
  /** What the holder gives on this connection. */
  mayOffer?: (discoveryKey: string) => boolean;
}

function connect(options: ConnectOptions): () => void {
  const { holder, reader, mayOffer } = options;
  const near: any = Hypercore.createProtocolStream(true);
  const far: any = Hypercore.createProtocolStream(false);
  holder.replicate(near.noiseStream, mayOffer);
  reader.replicate(far.noiseStream);
  near.pipe(far).pipe(near);
  return () => {
    near.destroy();
    far.destroy();
  };
}

it("a small file whose newest bytes came on no connection is told of again when the next one opens", async () => {
  const holder = newStore();
  const own = await holder.openOwn("album");
  await own.put("/device.json", Buffer.from("old"));

  const reader = newStore();
  const cutFirst = connect({ holder, reader });
  const [openErr, drive] = await reader.open(own.key, { timeoutMs: 5_000 });
  if (openErr) throw openErr;
  await expect.poll(() => drive.readSmall("/device.json", 100, { timeoutMs: 500 })).toBe("old");
  cutFirst();
  await expect.poll(() => drive.stats().peers).toBe(0);
  await own.put("/device.json", Buffer.from("new"));

  // The holder does not know this phone yet: it gives the index, and not the bytes.
  const index = holder.discoveryKeyOf(own.key);
  const cutSecond = connect({ holder, reader, mayOffer: (core) => core === index });
  await expect.poll(() => drive.stats().length).toBe(3);
  await drive.fetchIndex({ timeoutMs: 2_000 });
  expect(await drive.readSmall("/device.json", 100, { timeoutMs: 300 })).toBe("old");
  cutSecond();
  await expect.poll(() => drive.stats().peers).toBe(0);

  const told: Promise<string | undefined>[] = [];
  const stop = drive.onChange(() => {
    told.push(drive.readSmall("/device.json", 100, { timeoutMs: 2_000 }));
  });
  const cutThird = connect({ holder, reader });
  await expect.poll(() => told.length).toBeGreaterThan(0);
  expect(await told[0]).toBe("new");
  cutThird();
  await expect.poll(() => drive.stats().peers).toBe(0);

  // Read in full: a later connection has nothing to tell.
  told.length = 0;
  connect({ holder, reader });
  await expect.poll(() => drive.stats().peers).toBe(1);
  expect(told).toEqual([]);
  stop();
}, 20_000);

/** A phone with the whole index of `holder`'s drive and none of the bytes, connected to it for the index alone. */
async function indexOnly() {
  const [holder, reader] = [newStore(), newStore()];
  const own = await holder.openOwn("album");
  await own.put("/kept.json", Buffer.from("kept"));
  await own.put("/lists.json", Buffer.from("lists"));
  const index = holder.discoveryKeyOf(own.key);
  const cut = connect({ holder, reader, mayOffer: (core) => core === index });
  const [openErr, drive] = await reader.open(own.key, { timeoutMs: 5_000 });
  if (openErr) throw openErr;
  await expect.poll(() => drive.stats().length).toBe(own.version());
  await drive.fetchIndex({ timeoutMs: 2_000 });
  return { holder, reader, own, drive, cut };
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

it("a read that waits for no phone asks none", async () => {
  const { holder, reader, drive, cut } = await indexOnly();
  cut();
  connect({ holder, reader });
  await expect.poll(() => drive.stats().peers).toBeGreaterThan(0);
  // The first bytes name the store of the others.
  expect(await drive.readSmall("/kept.json", 100, { timeoutMs: 2_000 })).toBe("kept");
  const readHere = () => drive.readSmall("/lists.json", 100, { timeoutMs: 1_000, wait: false });
  expect(await readHere()).toBeUndefined();
  await pause(1_000);
  expect(await readHere()).toBeUndefined();
}, 20_000);

it("bytes that a read gave up on while they were cleared do not come back", async () => {
  const { holder, reader, own, drive, cut } = await indexOnly();
  const before = own.version();
  const reading = drive.readSmall("/lists.json", 100, { timeoutMs: 1_500 });
  await own.del("/lists.json");
  await expect.poll(() => drive.version()).toBe(own.version());
  await drive.fetchIndex({ timeoutMs: 1_000 });
  const [clearErr] = await drive.clearDeleted({ timeoutMs: 5_000 });
  expect(clearErr).toBeNull();
  await reading;

  cut();
  connect({ holder, reader });
  expect(await drive.readSmall("/kept.json", 100, { timeoutMs: 2_000 })).toBe("kept");
  await pause(1_000);
  const [copyErr, copy] = await reader.openAt(own.key, before, { timeoutMs: 2_000 });
  if (copyErr) throw copyErr;
  expect(await copy.has("/lists.json")).toBe(false);
}, 20_000);

it("a copy let go of during a read asks for nothing any more", async () => {
  const { holder, reader, own, drive, cut } = await indexOnly();
  const [copyErr, copy] = await reader.openAt(own.key, own.version(), { timeoutMs: 2_000 });
  if (copyErr) throw copyErr;
  const reading = copy.readSmall("/lists.json", 100, { timeoutMs: 500 }).catch(() => undefined);
  await pause(100);
  await reader.release(copy);
  await reading;

  cut();
  connect({ holder, reader });
  expect(await drive.readSmall("/kept.json", 100, { timeoutMs: 2_000 })).toBe("kept");
  await pause(1_000);
  expect(await drive.has("/lists.json")).toBe(false);
}, 20_000);
