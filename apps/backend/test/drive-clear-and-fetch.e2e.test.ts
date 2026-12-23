/** Real drives: a clear waits for an open range, and a fetch from a closed or lying core rejects. */
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { fetchFile } from "../src/adapters/drive-range.ts";
import { BLOCK_BYTES } from "../src/adapters/drive-writer.ts";

const MEGABYTE = 1024 * 1024;
const undo: Array<() => unknown> = [];
afterEach(async () => {
  for (const run of undo.splice(0).reverse()) await run();
});
function dir(): string {
  const made = mkdtempSync(join(tmpdir(), "justus-clear-"));
  undo.push(() => rmSync(made, { recursive: true, force: true }));
  return made;
}
function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("clearDeleted and an open range", () => {
  it("does not clear while the range is open, does after it closes", async () => {
    const a = createHyperDriveStore(dir());
    const b = createHyperDriveStore(dir());
    undo.push(
      () => a.close(),
      () => b.close(),
    );
    const own = await a.openOwn("x");
    await own.put("/keep.bin", randomBytes(2 * MEGABYTE));
    await own.put("/gone.bin", randomBytes(2 * MEGABYTE));
    const toCopy: any = a.replicate(true as never);
    const toOwner: any = b.replicate(false as never);
    toCopy.pipe(toOwner).pipe(toCopy);
    toCopy.on("error", () => {});
    toOwner.on("error", () => {});
    undo.push(() => (toCopy.destroy(), toOwner.destroy()));
    const [openErr, copy] = await b.open(own.key, { timeoutMs: 5_000 });
    if (openErr) throw openErr;
    while (copy.version() < own.version()) await sleep(20);
    expect(await copy.download("/keep.bin", { timeoutMs: 5_000 })).toBe("here");
    expect(await copy.download("/gone.bin", { timeoutMs: 5_000 })).toBe("here");
    const read = await copy.readRange("/gone.bin", { start: 0, end: Infinity, timeoutMs: 5_000 });
    if (read.kind !== "open") throw new Error(read.kind);
    await own.del("/gone.bin");
    await sleep(300);
    const [held] = await copy.clearDeleted({ timeoutMs: 300 });
    expect(held?.message).toBe("reads are under way");
    let bytes = 0;
    for await (const chunk of read.stream) bytes += chunk.byteLength;
    expect(bytes).toBe(2 * MEGABYTE);
    await sleep(20);
    const [after, cleared] = await copy.clearDeleted({ timeoutMs: 2_000 });
    expect(after).toBeNull();
    expect([...cleared!.paths]).toEqual(["/keep.bin"]);
    expect(await copy.has("/keep.bin")).toBe(true);
  }, 30_000);
});

describe("clearDeleted and a photo that waits for its phone", () => {
  it("clears meanwhile when the read gives way", async () => {
    const holder = createHyperDriveStore(dir());
    const near = createHyperDriveStore(dir());
    undo.push(
      () => holder.close(),
      () => near.close(),
    );
    const own = await holder.openOwn("x");
    await own.put("/keep.bin", randomBytes(MEGABYTE));
    await own.put("/away.bin", randomBytes(MEGABYTE));
    const toCopy: any = holder.replicate(true as never);
    const toOwner: any = near.replicate(false as never);
    toCopy.pipe(toOwner).pipe(toCopy);
    toCopy.on("error", () => {});
    toOwner.on("error", () => {});
    const [openErr, copy] = await near.open(own.key, { timeoutMs: 5_000 });
    if (openErr) throw openErr;
    while (copy.version() < own.version()) await sleep(20);
    expect(await copy.download("/keep.bin", { timeoutMs: 5_000 })).toBe("here");
    toCopy.destroy();
    toOwner.destroy();
    await sleep(100);

    const range = { start: 0, end: MEGABYTE - 1, timeoutMs: 1_500 };
    const counted = copy.readRange("/away.bin", range);
    expect((await copy.clearDeleted({ timeoutMs: 200 }))[0]?.message).toBe("reads are under way");
    expect((await counted).kind).toBe("timedOut");
    const givesWay = copy.readRange("/away.bin", { ...range, givesWay: true });
    expect((await copy.clearDeleted({ timeoutMs: 200 }))[0]).toBeNull();
    expect((await givesWay).kind).toBe("timedOut");
  }, 30_000);
});

describe("a fetch that cannot end well", () => {
  it("rejects at once when the drive closes mid-fetch", async () => {
    const a: any = new Corestore(dir());
    const b: any = new Corestore(dir());
    const own: any = new Hyperdrive(a.session());
    await own.ready();
    await own.put("/v.bin", randomBytes(4 * MEGABYTE));
    const copy: any = new Hyperdrive(b.session(), own.key);
    await copy.ready();
    const toCopy: any = a.replicate(true);
    const toOwner: any = b.replicate(false);
    toCopy.on("error", () => {});
    toOwner.on("error", () => {});
    toCopy.pipe(toOwner).pipe(toCopy);
    undo.push(
      () => a.close(),
      () => b.close(),
    );
    while (copy.core.length < own.core.length) await copy.update({ wait: true });
    await copy.entry("/v.bin");
    const core = (await copy.getBlobs()).core;
    toCopy.destroy();
    toOwner.destroy();
    const started = Date.now();
    const fetching = fetchFile(copy, "/v.bin", { timeoutMs: 8_000 }).then(
      (kind) => kind,
      (err: Error) => `rejected: ${err.message}`,
    );
    await sleep(100);
    await core.close();
    const result = await fetching;
    expect(result).toMatch(/^rejected/);
    expect(Date.now() - started).toBeLessThan(4_000);
  }, 30_000);

  it("rejects when the range ends but its blocks are not here", async () => {
    const core = Object.assign(new EventEmitter(), {
      has: async () => false,
      download: () => ({ done: async () => true, destroy() {} }),
    });
    const blob = { blockOffset: 0, blockLength: 2, byteLength: 2 * BLOCK_BYTES };
    const drive = {
      entry: async () => ({ value: { blob } }),
      getBlobs: async () => ({ core }),
    };
    await expect(fetchFile(drive, "/v", { timeoutMs: 500 })).rejects.toThrow("not local");
  });
});
