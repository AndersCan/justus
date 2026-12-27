import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { countBytesHere, fetchFile, hasFile, openRange } from "../src/adapters/drive-range.ts";
import { openDriveWriter, sweepOpenWrite } from "../src/adapters/drive-writer.ts";
import { copyFile } from "../src/drive-copy.ts";
import { steadyWire } from "./steady-wire.ts";

const MB = 1024 * 1024;
const BLOCK = 64 * 1024;
const dirs: string[] = [];
const stores: any[] = [];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "streams-"));
  dirs.push(dir);
  return dir;
}

function slow(ms: number): Transform {
  return new Transform({
    transform(chunk, _enc, cb) {
      setTimeout(() => cb(null, chunk), ms);
    },
  });
}

type Pair = { s1: any; s2: any };

// The holder (a) replicates to the remote (b); the delay, if any, sits on the holder-to-remote leg.
function link(a: any, b: any, delayMs = 0): Pair {
  const s1: any = a.replicate(true);
  const s2: any = b.replicate(false);
  if (delayMs > 0) s1.pipe(slow(delayMs)).pipe(s2).pipe(s1);
  else s1.pipe(s2).pipe(s1);
  return { s1, s2 };
}

function drop(pair: Pair): void {
  pair.s1.destroy();
  pair.s2.destroy();
}

async function setup(delayMs = 0, encryptionKey?: Buffer) {
  const dirA = tmp();
  const dirB = tmp();
  const a: any = new Corestore(dirA);
  stores.push(a);
  const own: any = new Hyperdrive(a.session(), { encryptionKey });
  await own.ready();
  const b: any = new Corestore(dirB);
  stores.push(b);
  const copy: any = new Hyperdrive(b.session(), own.key, { encryptionKey });
  await copy.ready();
  const pair = link(a, b, delayMs);
  return { dirA, a, b, own, copy, pair };
}

/** The first update can return before the peer has said how long the drive is. */
async function caughtUp(copy: any, own: any): Promise<void> {
  while (copy.core.length < own.core.length) {
    await copy.update({ wait: true });
    await sleep(10);
  }
}

async function countLocal(drive: any): Promise<number> {
  const core = (await drive.getBlobs()).core;
  let n = 0;
  for (let i = 0; i < core.length; i++) if (await core.has(i)) n++;
  return n;
}

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A copy of a 6 MB file whose holder sends 64 kB every 2 s, by a clock that stands still while this machine works. */
async function steadyHolder(path: string) {
  const { a, b, own, copy, pair } = await setup();
  drop(pair);
  const steady = steadyWire({
    blocksHere: () => (copy.blobs ? countLocal(copy) : Promise.resolve(0)),
  });
  const holder: any = a.replicate(true);
  const reader: any = b.replicate(false);
  holder.pipe(steady.wire).pipe(reader).pipe(holder);
  await own.put(path, randomBytes(6 * MB));
  await caughtUp(copy, own);
  return { copy, during: steady.during };
}

describe("drive writer streams", () => {
  it("reads back odd-chunk writes that the caller overwrote", async () => {
    const { own } = await setup();
    const bytes = randomBytes(200_001);
    const sizes = [1, 7, 65_537, 4_099, 70_001];
    const writer = openDriveWriter(own, { path: "/odd.bin", metadata: {} });
    let off = 0;
    let i = 0;
    while (off < bytes.length) {
      const n = Math.min(sizes[i++ % sizes.length], bytes.length - off);
      const chunk = Buffer.from(bytes.subarray(off, off + n));
      await writer.write(chunk);
      chunk.fill(0);
      off += n;
    }
    await writer.end();

    const got = await own.get("/odd.bin");
    expect(Buffer.from(got).equals(bytes)).toBe(true);

    await own.put("/ref.bin", bytes);
    const entry = await own.entry("/odd.bin");
    const ref = await own.entry("/ref.bin");
    expect(entry.value.blob.blockLength).toBe(ref.value.blob.blockLength);
    expect(entry.value.blob.blockLength).toBe(4);
  });

  it("abort clears the open write's blocks and keeps the older file", async () => {
    const { own } = await setup();
    const old = randomBytes(1000);
    await own.put("/f.bin", old);
    const core = (await own.getBlobs()).core;
    const start = core.length;

    const writer = openDriveWriter(own, { path: "/f.bin", metadata: {} });
    const chunk = randomBytes(BLOCK);
    for (let i = 0; i < 48; i++) await writer.write(chunk); // 3 MB
    const written = core.length;
    // A put started during the open write must survive the abort.
    const mid = randomBytes(10_000);
    const putting = own.put("/mid.bin", mid);
    await writer.abort();
    await putting;

    for (let i = start; i < written; i++) expect(await core.has(i)).toBe(false);
    expect(Buffer.from(await own.get("/f.bin")).equals(old)).toBe(true);
    expect(Buffer.from(await own.get("/mid.bin")).equals(mid)).toBe(true);

    const later = randomBytes(5000);
    await own.put("/later.bin", later);
    expect(Buffer.from(await own.get("/later.bin")).equals(later)).toBe(true);

    const w2 = openDriveWriter(own, { path: "/second.bin", metadata: {} });
    await w2.write(randomBytes(100 * 1024));
    await w2.end();
    expect((await own.get("/second.bin")).length).toBe(100 * 1024);
  });

  it("sweep after a crash clears the leaked blocks once", async () => {
    const { dirA, a, own } = await setup();
    const old = randomBytes(5000);
    await own.put("/keep.bin", old);
    const core = (await own.getBlobs()).core;
    const start = core.length;

    const writer = openDriveWriter(own, { path: "/leak.bin", metadata: {} });
    const chunk = randomBytes(BLOCK);
    for (let i = 0; i < 48; i++) await writer.write(chunk);
    const leakedTo = core.length;
    await a.close();

    const reopened: any = new Corestore(dirA);
    stores.push(reopened);
    const own2: any = new Hyperdrive(reopened.session(), own.key);
    await own2.ready();
    const core2 = (await own2.getBlobs()).core;

    expect(await sweepOpenWrite(own2)).toBeGreaterThan(0);
    for (let i = start; i < leakedTo; i++) expect(await core2.has(i)).toBe(false);
    expect(Buffer.from(await own2.get("/keep.bin")).equals(old)).toBe(true);
    expect(await sweepOpenWrite(own2)).toBe(0);
  });

  it("a failing append rejects the write, spares a waiting put, and leaves nothing to sweep", async () => {
    const d = tmp();
    const store: any = new Corestore(d);
    const drive: any = new Hyperdrive(store.session());
    await drive.ready();
    await drive.put("/old", randomBytes(MB));
    const core = (await drive.getBlobs()).core;
    const append = core.append.bind(core);
    let n = 0;
    core.append = (...a: any[]) =>
      ++n === 3 ? Promise.reject(new Error("disk full")) : append(...a);
    const writer = openDriveWriter(drive, { path: "/clip" });
    const work = (async () => {
      for (let i = 0; i < 6; i++) await writer.write(randomBytes(MB));
      await writer.end();
    })();
    work.catch(() => {});
    await sleep(1);
    const bytes = randomBytes(3 * MB);
    const put = drive.put("/waiting", bytes);
    await expect(work).rejects.toThrow("disk full");
    await writer.abort();
    await put;
    expect((await drive.get("/waiting")).equals(bytes)).toBe(true);
    expect(await drive.entry("/clip")).toBe(null);
    await store.close();
    const again: any = new Corestore(d);
    const back: any = new Hyperdrive(again.session());
    await back.ready();
    expect(await sweepOpenWrite(back)).toBe(0);
    expect(await countLocal(back)).toBe((MB + 3 * MB) / BLOCK);
    expect((await back.get("/waiting", { timeout: 500 })).equals(bytes)).toBe(true);
    await again.close();
  });

  it("a normal end leaves no marker", async () => {
    const { own } = await setup();
    const writer = openDriveWriter(own, { path: "/ok.bin", metadata: {} });
    await writer.write(randomBytes(3 * MB));
    await writer.end();
    // Saved as empty once the write ends; a run left in it would be a leaked marker.
    const { core } = await own.getBlobs();
    const saved = await core.getUserData("justus/open-writes");
    expect(saved?.length ?? 0).toBe(0);
    expect(await sweepOpenWrite(own)).toBe(0);
    expect((await own.get("/ok.bin")).length).toBe(3 * MB);
  });
});

describe("drive range streams", () => {
  it("an offline holder times out; an online fetch makes the file local", async () => {
    const { a, b, own, copy, pair } = await setup();
    await own.put("/big.bin", randomBytes(8 * MB));
    await caughtUp(copy, own);
    drop(pair);

    const t0 = Date.now();
    const range = await openRange(copy, "/big.bin", { start: 0, end: 8 * MB - 1, timeoutMs: 300 });
    expect(range.kind).toBe("timedOut");
    expect(await fetchFile(copy, "/big.bin", { timeoutMs: 300 })).toBe("timedOut");
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(await hasFile(copy, "/big.bin")).toBe(false);

    const again = link(a, b);
    await caughtUp(copy, own);
    expect(await fetchFile(copy, "/big.bin", { timeoutMs: 5000 })).toBe("here");
    expect(await hasFile(copy, "/big.bin")).toBe(true);
    drop(again);
    const offline = await openRange(copy, "/big.bin", { start: 0, end: 9, timeoutMs: 300 });
    expect(offline.kind).toBe("open");
  });

  it("a holder that disappears mid-stream fails the read within 3 s", async () => {
    const { own, copy, pair } = await setup(20);
    await own.put("/big.bin", randomBytes(8 * MB));
    await caughtUp(copy, own);
    const range: any = await openRange(copy, "/big.bin", {
      start: 0,
      end: 8 * MB - 1,
      timeoutMs: 1000,
    });
    expect(range.kind).toBe("open");

    const t0 = Date.now();
    const consume = async () => {
      let first = true;
      for await (const _chunk of range.stream) {
        if (first) {
          first = false;
          drop(pair);
        }
      }
    };
    await expect(consume()).rejects.toBeDefined();
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("destroying the stream stops the fetching", async () => {
    const { own, copy } = await setup(20);
    await own.put("/big.bin", randomBytes(8 * MB));
    await caughtUp(copy, own);
    const total = (await own.getBlobs()).core.length;

    const range: any = await openRange(copy, "/big.bin", {
      start: 0,
      end: 8 * MB - 1,
      timeoutMs: 2000,
    });
    expect(range.kind).toBe("open");
    const iter = range.stream[Symbol.asyncIterator]();
    await iter.next();
    range.stream.destroy();

    // In-flight downloads may land for a moment after destroy; wait for two equal counts.
    let last = -1;
    let count = await countLocal(copy);
    for (let i = 0; i < 20 && count !== last; i++) {
      await sleep(250);
      last = count;
      count = await countLocal(copy);
    }
    expect(count).toBe(last);
    expect(count).toBeLessThan(total);
  });

  // Everything the reader asks for at once comes back as one message, and a message is of no use before its last byte is here.
  it("a slow but steady holder gets a fetch longer than timeoutMs", async () => {
    const { copy, during } = await steadyHolder("/slow.bin");
    const took = await during(() => fetchFile(copy, "/slow.bin", { timeoutMs: 30_000 }));
    expect(took.result).toBe("here");
    expect(took.ms).toBeGreaterThan(30_000);
  }, 60_000);

  it("a slow but steady holder gets a whole read longer than timeoutMs", async () => {
    const { copy, during } = await steadyHolder("/slow.bin");
    async function read() {
      const options = { start: 0, end: Infinity, timeoutMs: 30_000 };
      const range = await openRange(copy, "/slow.bin", options);
      if (range.kind !== "open") return range.kind;
      let bytes = 0;
      for await (const chunk of range.stream) bytes += chunk.byteLength;
      return bytes;
    }
    const took = await during(read);
    expect(took.result).toBe(6 * MB);
    expect(took.ms).toBeGreaterThan(30_000);
  }, 60_000);
});

/** Bytes of file blocks that are on this device. */
async function bytesHeld(drive: any): Promise<number> {
  const { core } = await drive.getBlobs();
  let bytes = 0;
  for (let i = 0; i < core.length; i++) {
    const block = await core.get(i, { wait: false });
    bytes += block?.byteLength ?? 0;
  }
  return bytes;
}

type FalseEntry = {
  name: string;
  /** Size of each of the 160 blocks. */
  block: number;
  /** What the entry says, given what it should say. */
  says(blob: BlobEntry): Partial<BlobEntry>;
};
type BlobEntry = {
  blockOffset: number;
  byteOffset: number;
  blockLength: number;
  byteLength: number;
  blockMap?: boolean;
};

const BLOCKS = 160;
const CLAIMED = BLOCKS * BLOCK;
const MISSHAPEN: FalseEntry[] = [
  { name: "one block for 10 MB", block: BLOCK, says: () => ({ blockLength: 1 }) },
  { name: "more blocks than its size needs", block: BLOCK, says: () => ({ byteLength: BLOCK }) },
  { name: "a block map", block: BLOCK, says: () => ({ blockMap: true }) },
];
const LARGE_BLOCKS: FalseEntry = {
  name: "blocks of 1 MB",
  block: MB,
  says: () => ({ byteLength: CLAIMED }),
};

async function putFalseEntry(own: any, entry: FalseEntry): Promise<void> {
  const { core } = await own.getBlobs();
  const blockLength = BLOCKS;
  const byteLength = BLOCKS * entry.block;
  const blob = { blockOffset: core.length, byteOffset: core.byteLength, blockLength, byteLength };
  for (let i = 0; i < BLOCKS; i++) await core.append(randomBytes(entry.block));
  await own.putEntry("/false.mp4", { blob: { ...blob, ...entry.says(blob) } });
}

describe("files as every writer makes them", () => {
  const sizes = [0, 1, BLOCK - 1, BLOCK, BLOCK + 1, 5 * BLOCK, 40 * BLOCK + 7];
  for (const encryptionKey of [undefined, randomBytes(32)]) {
    it(`arrive whole at every size, ${encryptionKey ? "encrypted" : "plain"}`, async () => {
      const { own, copy } = await setup(0, encryptionKey);
      const files = new Map<string, Buffer>();
      for (const size of sizes) {
        const data = randomBytes(size);
        files.set(`/put-${size}`, data).set(`/pieces-${size}`, data);
        await own.put(`/put-${size}`, data);
        const writer = openDriveWriter(own, { path: `/pieces-${size}` });
        for (let at = 0, piece = 1; at < size; at += piece, piece = (piece * 7 + 3) % 150_001) {
          await writer.write(data.subarray(at, at + piece));
        }
        await writer.end();
      }
      await caughtUp(copy, own);
      for (const [path, data] of files) {
        const range = { start: 0, end: Infinity, timeoutMs: 5_000 };
        const read = await openRange(copy, path, range);
        const chunks: Uint8Array[] = [];
        if (read.kind === "open") for await (const chunk of read.stream) chunks.push(chunk);
        expect([path, read.kind]).toEqual([path, data.length === 0 ? "outside" : "open"]);
        expect(Buffer.concat(chunks).equals(data)).toBe(true);
        expect([path, await fetchFile(copy, path, { timeoutMs: 5_000 })]).toEqual([path, "here"]);
        expect([path, await hasFile(copy, path)]).toEqual([path, true]);
      }
    });
  }
});

describe("an entry that says something false about its file", { timeout: 60_000 }, () => {
  for (const entry of MISSHAPEN) {
    it(`with ${entry.name} is refused before any byte arrives`, async () => {
      const { own, copy } = await setup();
      await putFalseEntry(own, entry);
      await caughtUp(copy, own);
      const range = { start: 0, end: 0, timeoutMs: 2_000 };
      const read = await openRange(copy, "/false.mp4", range);
      if (read.kind === "open") read.stream.destroy();
      const fetched = await fetchFile(copy, "/false.mp4", { timeoutMs: 2_000 });
      const held = await bytesHeld(copy);
      expect({ read: read.kind, fetched, held }).toEqual({
        read: "missing",
        fetched: "missing",
        held: 0,
      });
    });
  }

  for (const start of [0, 3 * BLOCK]) {
    it(`with ${LARGE_BLOCKS.name} stops at the first and keeps none, from byte ${start}`, async () => {
      const { own, copy } = await setup();
      await putFalseEntry(own, LARGE_BLOCKS);
      await caughtUp(copy, own);
      const range = { start, end: Infinity, timeoutMs: 5_000 };
      let arrived = 0;
      (await copy.getBlobs()).core.on("download", (_: number, bytes: number) => (arrived += bytes));
      const read = await openRange(copy, "/false.mp4", range);
      if (read.kind === "open") {
        read.stream.resume();
        await new Promise((resolve) => read.stream.on("close", () => resolve(undefined)));
      }
      await sleep(1_000);
      expect(await bytesHeld(copy)).toBe(0);
      expect(arrived).toBeLessThanOrEqual(20 * MB);
      const before = arrived;
      expect((await openRange(copy, "/false.mp4", range)).kind).toBe("missing");
      expect(await fetchFile(copy, "/false.mp4", { timeoutMs: 2_000 })).toBe("missing");
      expect(arrived).toBe(before);
    });
  }

  it(`with ${LARGE_BLOCKS.name} is not downloaded either`, async () => {
    const { own, copy } = await setup();
    await putFalseEntry(own, LARGE_BLOCKS);
    await caughtUp(copy, own);
    expect(await fetchFile(copy, "/false.mp4", { timeoutMs: 5_000 })).toBe("missing");
    await sleep(1_000);
    expect(await bytesHeld(copy)).toBe(0);
  });
});

/** Appends these blocks as they are and names them in one entry, with a size that fits their number. */
async function putBlocks(own: any, path: string, blocks: Buffer[]): Promise<void> {
  const { core } = await own.getBlobs();
  const blob = { blockOffset: core.length, byteOffset: core.byteLength, blockLength: BLOCKS };
  await core.append(blocks);
  await own.putEntry(path, { blob: { ...blob, byteLength: CLAIMED } });
}

async function countArrivals(drive: any): Promise<() => number> {
  let arrived = 0;
  (await drive.getBlobs()).core.on("download", () => arrived++);
  return () => arrived;
}

function fullBlocks(count: number): Buffer[] {
  return Array.from({ length: count }, () => randomBytes(BLOCK));
}

function emptyBlocks(count: number): Buffer[] {
  return Array.from({ length: count }, () => Buffer.alloc(0));
}

describe("a file with a block of another size than its place needs", { timeout: 60_000 }, () => {
  const wrong = [
    { name: "empty blocks first", blocks: () => [...emptyBlocks(5_000), ...fullBlocks(BLOCKS)] },
    { name: "a short block first", blocks: () => [randomBytes(9), ...fullBlocks(BLOCKS)] },
    {
      name: "a short last block",
      blocks: () => [...fullBlocks(BLOCKS - 1), randomBytes(9), ...emptyBlocks(5_000)],
    },
  ];
  for (const { name, blocks } of wrong) {
    it(`is refused with ${name}, and nothing more of it is fetched`, async () => {
      const { own, copy } = await setup();
      await putBlocks(own, "/wrong.mp4", blocks());
      await caughtUp(copy, own);
      const arrived = await countArrivals(copy);
      const last = { start: CLAIMED - BLOCK, end: Infinity, timeoutMs: 5_000 };
      const range = name.includes("last") ? last : { ...last, start: 0 };
      const read = await Promise.race([openRange(copy, "/wrong.mp4", range), sleep(5_000)]);
      expect(read).toEqual({ kind: "missing" });
      await sleep(500);
      const before = arrived();
      expect(before).toBeLessThanOrEqual(BLOCKS);
      expect(await fetchFile(copy, "/wrong.mp4", { timeoutMs: 2_000 })).toBe("missing");
      expect(await openRange(copy, "/wrong.mp4", range)).toEqual({ kind: "missing" });
      expect(arrived()).toBe(before);
    });
  }

  it("is not downloaded", async () => {
    const { own, copy } = await setup();
    await putBlocks(own, "/wrong.mp4", [...emptyBlocks(100), ...fullBlocks(BLOCKS)]);
    await caughtUp(copy, own);
    expect(await fetchFile(copy, "/wrong.mp4", { timeoutMs: 5_000 })).toBe("missing");
    await sleep(500);
    expect(await bytesHeld(copy)).toBe(0);
  });

  it("gives no bytes from after its end to a read that starts behind the empty block", async () => {
    const { own, copy } = await setup();
    const blocks = [...emptyBlocks(1), ...fullBlocks(BLOCKS - 1), ...emptyBlocks(5_000)];
    await putBlocks(own, "/wrong.mp4", blocks);
    await caughtUp(copy, own);
    const arrived = await countArrivals(copy);
    const range = { start: BLOCK, end: Infinity, timeoutMs: 5_000 };
    const read = await openRange(copy, "/wrong.mp4", range);
    if (read.kind !== "open") throw new Error(read.kind);
    read.stream.resume();
    const closed = new Promise((resolve) => read.stream.on("close", () => resolve("closed")));
    expect(await Promise.race([closed, sleep(5_000)])).toBe("closed");
    await sleep(500);
    expect(arrived()).toBeLessThan(BLOCKS);
  });

  it("is refused and deleted when its blocks were here before", async () => {
    const { own, copy } = await setup();
    await putBlocks(own, "/wrong.mp4", [...emptyBlocks(1), ...fullBlocks(BLOCKS)]);
    await caughtUp(copy, own);
    const { core } = await copy.getBlobs();
    await core.download({ start: 0, end: BLOCKS }).done();
    expect(await bytesHeld(copy)).toBe(CLAIMED - BLOCK);
    const range = { start: 0, end: Infinity, timeoutMs: 2_000 };
    expect(await openRange(copy, "/wrong.mp4", range)).toEqual({ kind: "missing" });
    expect(await bytesHeld(copy)).toBe(0);
  });
});

/** Files no version is known to write. On the phone's own drive they must stay whatever they look like. */
const ODD_OWN_FILES = [
  { name: "short blocks before its end", sizes: [BLOCK, BLOCK - 1, 6] },
  { name: "more blocks than its size needs", sizes: [100, 100, 100] },
  { name: "a block larger than a full one", sizes: [BLOCK, BLOCK + 1, 6] },
];

describe("a file on the phone's own drive", { timeout: 60_000 }, () => {
  for (const { name, sizes } of ODD_OWN_FILES) {
    it(`with ${name} is read, copied and kept`, async () => {
      const { own } = await setup();
      const blocks = sizes.map((size) => randomBytes(size));
      const whole = Buffer.concat(blocks);
      const { core } = await own.getBlobs();
      const place = { blockOffset: core.length, byteOffset: core.byteLength };
      await core.append(blocks);
      const blob = { ...place, blockLength: blocks.length, byteLength: whole.length };
      await own.putEntry("/odd.jpg", { blob });

      const copied: Buffer[] = [];
      const result = await copyFile({
        from: {
          readRange: (path: string, options: Parameters<typeof openRange>[2]) =>
            openRange(own, path, options),
        },
        to: {
          writeStream: () => ({
            write: (chunk: Uint8Array) => Promise.resolve(void copied.push(Buffer.from(chunk))),
            end: () => Promise.resolve(),
            abort: () => Promise.resolve(),
          }),
        },
        path: "/odd.jpg",
        timeoutMs: 1_000,
      });
      expect(result).toBe("copied");
      expect(Buffer.concat(copied).equals(whole)).toBe(true);
      const from = blocks[0].length + 1;
      const range = { start: from, end: whole.length - 1, timeoutMs: 1_000 };
      const read = await openRange(own, "/odd.jpg", range);
      if (read.kind !== "open") throw new Error(`the read is ${read.kind}`);
      const chunks: Uint8Array[] = [];
      for await (const chunk of read.stream) chunks.push(chunk);
      expect(Buffer.concat(chunks).equals(whole.subarray(from))).toBe(true);
      expect(await hasFile(own, "/odd.jpg")).toBe(true);
      const oddBlocks = { from: 0, to: core.length };
      expect(await countBytesHere(core, { blocks: oddBlocks, byteLength: whole.length })).toBe(
        whole.length,
      );
    });
  }
});

describe("giving disk space back", () => {
  it("compacts once, after a large clear and a quiet while", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const events: { event: string; clearedBytes?: unknown }[] = [];
    const store = createHyperDriveStore(
      tmp(),
      (event: string, fields?: Record<string, unknown>) => {
        events.push({ event, clearedBytes: fields?.clearedBytes });
      },
    );
    const compactions = () => events.filter((e) => e.event === "store.compacted");
    try {
      const drive = await store.openOwn("folder/a");
      await drive.put("/photos/small.jpg", randomBytes(MB));
      await drive.clear("/photos/small.jpg");
      vi.advanceTimersByTime(60_000);
      const writer = drive.writeStream("/photos/clip.mp4");
      for (let i = 0; i < 70; i++) await writer.write(randomBytes(MB));
      await writer.end();
      await drive.clear("/photos/clip.mp4");
      await drive.clear("/photos/clip.mp4");
      vi.advanceTimersByTime(29_000);
      expect(compactions()).toEqual([]);
      vi.advanceTimersByTime(2_000);
      vi.useRealTimers();
      while (compactions().length === 0) await sleep(10);
      expect(compactions()).toEqual([{ event: "store.compacted", clearedBytes: 71 * MB }]);
    } finally {
      vi.useRealTimers();
      await store.close();
    }
  });
});
