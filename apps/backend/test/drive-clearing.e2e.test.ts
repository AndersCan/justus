/** Real drives: clearing a file that is being fetched or sent, and getting its space back. */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createHyperDriveStore,
  type HyperDriveStore,
  type HyperDriveStoreOptions,
} from "../src/adapters/hyper-drive-store.ts";
import { type Drive, StoreLockedError } from "../src/ports/drive-store.ts";
import { eventually } from "./p2p-scenarios.ts";

/** The store's engine. It has no types. */
const RocksDB = createRequire(import.meta.url)("rocksdb-native");
const MEGABYTE = 1_000_000;
const WAIT = { timeoutMs: 5_000 };
const CLEARS_THAT_STALL = 8;
const undo: Array<() => unknown> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const run of undo.splice(0).reverse()) await run();
});

function newStore(options?: HyperDriveStoreOptions) {
  const dir = mkdtempSync(join(tmpdir(), "justus-clearing-"));
  const store = createHyperDriveStore(dir, undefined, options);
  undo.push(
    () => rmSync(dir, { recursive: true, force: true }),
    () => store.close(),
  );
  return { dir, store };
}

interface Link {
  /** How often the phones were connected. */
  count: number;
}

/** Connects two stores, and again each time the connection is lost, as the network does. */
function keepConnected(one: HyperDriveStore, other: HyperDriveStore): Link {
  const link = { count: 0 };
  let isOver = false;
  let drop = () => {};
  function connect(): void {
    if (isOver) return;
    link.count++;
    const ends: any[] = [one.replicate(true as never), other.replicate(false as never)];
    const [left, right] = ends;
    left.pipe(right).pipe(left);
    drop = () => ends.forEach((end) => end.destroy());
    for (const end of ends) end.on("error", () => {});
    left.on("close", () => {
      right.destroy();
      setTimeout(connect, 50);
    });
  }
  connect();
  undo.push(() => {
    isOver = true;
    drop();
  });
  return link;
}

async function openOn(store: HyperDriveStore, own: Drive): Promise<Drive> {
  const [err, drive] = await store.open(own.key, WAIT);
  if (err) throw err;
  await eventually(
    async () => drive.version(),
    (version) => version >= own.version(),
    "the drive has synced",
  );
  return drive;
}

function diskMegabytes(dir: string): number {
  return Number(execFileSync("du", ["-sm", dir]).toString().split("\t")[0]);
}

describe("clearWhenIdle on real drives", () => {
  it("stops this phone's download of the file, and none of it comes back", async () => {
    const [sender, receiver] = [newStore(), newStore()];
    const own = await sender.store.openOwn("x");
    await own.put("/a.heic", randomBytes(60 * MEGABYTE));
    keepConnected(sender.store, receiver.store);
    const copy = await openOn(receiver.store, own);
    const download = copy.download("/a.heic", WAIT);
    await eventually(
      () => copy.bytesHere("/a.heic"),
      (bytes) => bytes > 0,
      "the first blocks arrive",
    );
    expect(await copy.has("/a.heic")).toBe(false);
    expect(await copy.clearWhenIdle("/a.heic", WAIT)).toBe("cleared");
    expect(await download).toBe("timedOut");
    // Blocks that were on their way still arrive now.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await copy.bytesHere("/a.heic")).toBe(0);
    expect(await copy.download("/a.heic", WAIT)).toBe("here");
  }, 20_000);

  it("clears files in the middle of being sent, and the next photo still arrives", async () => {
    const [sender, receiver] = [newStore(), newStore()];
    const own = await sender.store.openOwn("x");
    const link = keepConnected(sender.store, receiver.store);
    // The other phone counts what it asked for in vain, over all files: one clear alone does not stall it.
    for (let file = 1; file <= CLEARS_THAT_STALL; file++) {
      const path = `/${file}.heic`;
      await own.put(path, randomBytes(15 * MEGABYTE));
      const copy = await openOn(receiver.store, own);
      const download = copy.download(path, { timeoutMs: 300 });
      // Asked without a pause: a fast phone sends the whole file between two slower looks.
      while (!(await own.sentWithin(path, 10_000))) await setImmediate();
      expect(await own.clearWhenIdle(path, WAIT)).toBe("cleared");
      expect(await download).toBe("timedOut");
    }
    await own.put("/next.heic", randomBytes(2 * MEGABYTE));
    const copy = await openOn(receiver.store, own);
    expect(await copy.download("/next.heic", { timeoutMs: 3_000 })).toBe("here");
    expect(link.count).toBeGreaterThan(CLEARS_THAT_STALL);
  }, 20_000);

  it("keeps the connection of a phone that already has the whole file", async () => {
    const [sender, receiver] = [newStore(), newStore()];
    const own = await sender.store.openOwn("x");
    await own.put("/a.heic", randomBytes(2 * MEGABYTE));
    const link = keepConnected(sender.store, receiver.store);
    const copy = await openOn(receiver.store, own);
    expect(await copy.download("/a.heic", WAIT)).toBe("here");
    await eventually(
      async () => own.heldByPeer?.("/a.heic", WAIT),
      (held) => held === "yes",
      "the other phone says it has it",
    );
    expect(await own.clearWhenIdle("/a.heic", WAIT)).toBe("cleared");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(link.count).toBe(1);
    expect(await own.download("/a.heic", WAIT)).toBe("here");
  }, 20_000);

  it("finds the holder of a later file only, also on a new connection", async () => {
    const [sender, receiver] = [newStore(), newStore()];
    const own = await sender.store.openOwn("x");
    for (const path of ["/a", "/b", "/c"]) await own.put(path, randomBytes(MEGABYTE));
    const first = keepConnected(sender.store, receiver.store);
    const copy = await openOn(receiver.store, own);
    expect(await copy.download("/c", WAIT)).toBe("here");
    await undo.pop()?.();
    expect(first.count).toBe(1);
    keepConnected(sender.store, receiver.store);
    await eventually(
      async () => own.stats().peers,
      (peers) => peers === 1,
      "connected again",
    );
    expect(await own.heldByPeer?.("/c", { timeoutMs: 2_000 })).toBe("yes");
    expect(await own.heldByPeer?.("/a", { timeoutMs: 2_000 })).toBe("no");
  }, 20_000);
});

describe("giveSpaceBack on a real store", () => {
  /** 20 photos of 2 MB in a store that a copying pass went through before, so all sit in one data file. */
  async function settledStore(options: HyperDriveStoreOptions) {
    let freeBytes: number | undefined = 10_000 * MEGABYTE;
    const made = newStore({ freeBytes: () => freeBytes });
    const own = await made.store.openOwn("x");
    for (let photo = 0; photo < 21; photo++) await own.put(`/${photo}`, randomBytes(2 * MEGABYTE));
    await own.clearWhenIdle("/20", WAIT);
    await made.store.giveSpaceBack();
    // Half of the photos, spread over the store.
    for (let photo = 0; photo < 20; photo += 2) await own.clearWhenIdle(`/${photo}`, WAIT);
    freeBytes = options.freeBytes?.();
    return { ...made, own };
  }

  it("brings the space of cleared photos back on a store that was cleaned before", async () => {
    const { dir, store, own } = await settledStore({ freeBytes: () => 10_000 * MEGABYTE });
    expect(await store.giveSpaceBack()).toBe("given");
    expect(diskMegabytes(dir)).toBeLessThan(28);
    expect(await own.has("/1")).toBe(true);
  }, 20_000);

  it("copies nothing with too little room, and owes the space", async () => {
    const compact = vi.spyOn(RocksDB.prototype, "compactRange");
    const { dir, store, own } = await settledStore({ freeBytes: () => 80 * MEGABYTE });
    compact.mockClear();
    expect(await store.giveSpaceBack()).toBe("owed");
    expect(
      compact.mock.calls.map(([options]: any[]) => options.blobGarbageCollectionPolicy),
    ).toEqual([2]);
    expect(diskMegabytes(dir)).toBeGreaterThan(38);
    expect(await own.has("/1")).toBe(true);
  }, 20_000);

  it("owes the space after a failed pass that left the store usable", async () => {
    const { store } = newStore();
    const own = await store.openOwn("x");
    vi.spyOn(RocksDB.prototype, "compactRange").mockRejectedValueOnce(new Error("disk full"));
    expect(await store.giveSpaceBack()).toBe("owed");
    await own.put("/a", randomBytes(1_000));
    expect(await store.giveSpaceBack()).toBe("given");
  });

  it("takes no writes after a failed pass that locked the store, and does again once a write works", async () => {
    const { store } = newStore();
    const own = await store.openOwn("x");
    await own.put("/a", randomBytes(1_000));
    vi.spyOn(RocksDB.prototype, "compactRange").mockRejectedValue(new Error("disk full"));
    const probe = vi.spyOn(RocksDB.prototype, "delete");
    probe.mockRejectedValue(new Error("Batch was not applied"));
    expect(await store.isLocked()).toBe(false);
    await expect(store.giveSpaceBack()).rejects.toThrow(StoreLockedError);
    expect(await store.isLocked()).toBe(true);
    await expect(own.put("/b", randomBytes(1_000))).rejects.toThrow(StoreLockedError);
    await expect(own.clearWhenIdle("/a", WAIT)).rejects.toThrow(StoreLockedError);
    await expect(own.writeStream("/b").write(randomBytes(9))).rejects.toThrow(StoreLockedError);
    expect(await own.has("/a")).toBe(true);

    probe.mockRestore();
    const writer = own.writeStream("/b");
    await writer.write(randomBytes(1_000));
    await writer.end();
    expect(await store.isLocked()).toBe(false);
    expect(await own.clearWhenIdle("/a", WAIT)).toBe("cleared");
  });
});
