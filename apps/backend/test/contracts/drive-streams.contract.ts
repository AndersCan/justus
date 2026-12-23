/**
 * DriveStore contract cases for piece-by-piece reads, writes and copies (writeStream,
 * readRange, copyTo, has). Same portability rules as drive-store.contract.ts.
 */
import type { Drive, DriveEntry, DriveStore, RangeStream } from "../../src/ports/drive-store.ts";
import { type Check, eventually } from "../p2p-scenarios.ts";
import type { DriveCase, DriveNode, DriveWorld } from "./drive-store.contract.ts";

const bytes = (s: string) => Buffer.from(s, "utf8");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const BIG = 200_001;

/** A byte pattern that differs between neighbours and across the 64 KiB edge. */
function pattern(n: number): Uint8Array {
  return Uint8Array.from({ length: n }, (_, i) => (i * 31 + (i >> 8)) & 255);
}

function same(a: Uint8Array | Buffer, b: Uint8Array | Buffer): boolean {
  return Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
}

async function textOf(d: Drive, path: string): Promise<string | undefined> {
  const b = await d.readBytes(path);
  return b === undefined ? undefined : Buffer.from(b).toString("utf8");
}

async function entryOf(d: Drive, path: string): Promise<DriveEntry | undefined> {
  for await (const e of d.list("/")) if (e.path === path) return e;
  return undefined;
}

async function paths(d: Drive): Promise<string[]> {
  const found: string[] = [];
  for await (const e of d.list("/")) found.push(e.path);
  return found;
}

async function collect(s: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const c of s) parts.push(Buffer.from(c));
  return Buffer.concat(parts);
}

function collectOn(s: RangeStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    s.on("data", (c: Uint8Array) => parts.push(Buffer.from(c)));
    s.on("end", () => resolve(Buffer.concat(parts)));
    s.on("error", reject);
  });
}

async function openOk(store: DriveStore, key: string, t: Check): Promise<Drive> {
  const [err, drive] = await store.open(key, { timeoutMs: 10_000 });
  t.noErr([err], `open ${key.slice(0, 8)}`);
  if (!drive) throw new Error("open returned no drive");
  return drive;
}

/** `a` owns the drive "folder/x"; `b` opens it by key. Both connected. */
async function pair(world: DriveWorld, t: Check) {
  const a: DriveNode = await world.node();
  const b: DriveNode = await world.node();
  await a.connect();
  await b.connect();
  const own = await a.store.openOwn("folder/x");
  const remote = await openOk(b.store, own.key, t);
  return { a, b, own, remote };
}

async function writeAll(
  d: Drive,
  path: string,
  data: Uint8Array,
  sizes: number[],
  metadata?: Record<string, unknown>,
) {
  const w = d.writeStream(path, metadata ? { metadata } : undefined);
  let pos = 0;
  for (let k = 0; pos < data.length; k++) {
    const n = Math.min(sizes[k % sizes.length] ?? 1, data.length - pos);
    await w.write(data.subarray(pos, pos + n));
    pos += n;
  }
  return w;
}

export function streamCases(): DriveCase[] {
  return [
    {
      name: "S1 writeStream in odd chunks is invisible until end, then reads back whole with size and metadata",
      async run(world, t) {
        const { own } = await pair(world, t);
        const data = pattern(BIG);
        const w = await writeAll(own, "/big", data, [1, 4_099, 65_535, 7, 70_001], {
          kind: "video",
        });
        t.ok(!(await paths(own)).includes("/big"), "no entry before end");
        await w.end();
        t.ok(same((await own.readBytes("/big")) ?? new Uint8Array(), data), "same bytes after end");
        const e = await entryOf(own, "/big");
        t.eq(e?.size, BIG, "size");
        t.eq(e?.metadata, { kind: "video" }, "metadata");
      },
    },
    {
      name: "S2 writeStream abort keeps the older file, refuses writes, allows abort twice and a new write",
      async run(world, t) {
        const { own } = await pair(world, t);
        await own.put("/a", bytes("old"), { metadata: { v: 1 } });
        const w = own.writeStream("/a", { metadata: { v: 2 } });
        await w.write(bytes("new-part"));
        await w.abort();
        t.eq(await textOf(own, "/a"), "old", "older bytes kept");
        t.eq((await entryOf(own, "/a"))?.metadata, { v: 1 }, "older metadata kept");
        const late = await w.write(bytes("late")).then(
          () => "wrote",
          () => "rejected",
        );
        t.eq(late, "rejected", "write after abort");
        await w.abort();
        const w2 = own.writeStream("/a", { metadata: { v: 3 } });
        await w2.write(bytes("again"));
        await w2.end();
        t.eq(await textOf(own, "/a"), "again", "new writer works after abort");
      },
    },
    {
      name: "S3 abort after end leaves the finished file",
      async run(world, t) {
        const { own } = await pair(world, t);
        const w = own.writeStream("/g");
        await w.write(bytes("kept"));
        await w.end();
        await w.abort();
        t.eq(await textOf(own, "/g"), "kept", "file survives abort after end");
      },
    },
    {
      name: "S4 an empty file through writeStream has size 0 and copies",
      async run(world, t) {
        const { a, own } = await pair(world, t);
        const w = own.writeStream("/empty");
        await w.end();
        t.eq((await entryOf(own, "/empty"))?.size, 0, "size 0");
        const target = await a.store.openOwn("folder/empty-copies");
        t.eq(await own.copyTo("/empty", target, { timeoutMs: 2_000 }), "copied", "copied");
        t.eq((await target.readBytes("/empty"))?.length, 0, "copy is empty");
        t.eq((await entryOf(target, "/empty"))?.size, 0, "copy size 0");
        t.eq(await own.has("/empty"), true, "has an empty file");
        t.eq(await own.download("/empty", { timeoutMs: 2_000 }), "here", "download of empty file");
      },
    },
    {
      name: "S5 readRange gives exact slices, clamps end, and says outside or missing",
      async run(world, t) {
        const { own } = await pair(world, t);
        const data = pattern(BIG);
        await own.put("/r", data);
        const opts = { timeoutMs: 2_000 };
        const slice = async (start: number, end: number) => {
          const r = await own.readRange("/r", { start, end, ...opts });
          if (r.kind !== "open") throw new Error(`kind ${r.kind}`);
          return { r, bytes: await collect(r.stream) };
        };
        const mid = await slice(10, 99);
        t.eq(mid.bytes.length, 90, "10..99 is 90 bytes");
        t.ok(same(mid.bytes, data.subarray(10, 100)), "10..99 bytes");
        const edge = await slice(65_530, 65_545);
        t.ok(same(edge.bytes, data.subarray(65_530, 65_546)), "across 65536");
        const last = await slice(BIG - 1, BIG - 1);
        t.ok(same(last.bytes, data.subarray(BIG - 1)), "last byte");
        const past = await slice(BIG - 10, 999_999);
        t.eq(past.r.end, BIG - 1, "end clamped to last byte");
        t.eq(past.bytes.length, 10, "clamped read length");
        const onData = await own.readRange("/r", { start: 100, end: 199, ...opts });
        if (onData.kind !== "open") throw new Error(`kind ${onData.kind}`);
        t.ok(same(await collectOn(onData.stream), data.subarray(100, 200)), "on(data) bytes");
        const out = await own.readRange("/r", { start: BIG, end: BIG, ...opts });
        t.eq(out.kind === "outside" ? out.size : -1, BIG, "start at size is outside");
        t.eq(
          (await own.readRange("/nope", { start: 0, end: 1, ...opts })).kind,
          "missing",
          "missing path",
        );
      },
    },
    {
      name: "S6 has is true for own file, false for missing, false after clear",
      async run(world, t) {
        const { a } = await pair(world, t);
        const own = await a.store.openOwn("folder/alone");
        await own.put("/h", bytes("here"));
        t.eq(await own.has("/h"), true, "own file");
        t.eq(await own.bytesHere("/h"), 4, "bytes of an own file");
        t.eq(await own.bytesHere("/none"), 0, "bytes of a missing file");
        t.eq(await own.has("/none"), false, "missing file");
        await own.clear("/h");
        t.eq(await own.has("/h"), false, "after clear");
        t.eq(await own.bytesHere("/h"), 0, "bytes after clear");
      },
    },
    {
      name: "S7 readRange, copyTo and download settle timedOut on a cleared file nobody can send",
      async run(world, t) {
        const { a } = await pair(world, t);
        const own = await a.store.openOwn("folder/alone");
        await own.put("/c", bytes("x".repeat(100)));
        await own.clear("/c");
        const target = await a.store.openOwn("folder/timeout-copies");
        const opts = { timeoutMs: 300 };
        const r = await own.readRange("/c", { start: 0, end: 9, ...opts });
        t.eq(r.kind, "timedOut", "readRange");
        t.eq(await own.download("/c", opts), "timedOut", "download");
        t.eq(await own.copyTo("/c", target, opts), "timedOut", "copyTo");
        t.eq(await entryOf(target, "/c"), undefined, "no entry left on target");
      },
    },
    {
      name: "S8 copyTo between own drives copies bytes, size and metadata, replaces the older file, and says missing",
      async run(world, t) {
        const { a, own } = await pair(world, t);
        const data = pattern(BIG);
        await writeAll(own, "/src.bin", data, [65_536, 3, 9_001], { k: "v" }).then((w) => w.end());
        const target = await a.store.openOwn("album/copies", {
          albumKey: new Uint8Array(32).fill(9),
        });
        await target.put("/src.bin", bytes("older"), { metadata: { k: "old" } });
        const opts = { timeoutMs: 2_000 };
        t.eq(await own.copyTo("/src.bin", target, opts), "copied", "copied");
        t.ok(same((await target.readBytes("/src.bin")) ?? new Uint8Array(), data), "same bytes");
        const e = await entryOf(target, "/src.bin");
        t.eq(e?.size, BIG, "size");
        t.eq(e?.metadata, { k: "v" }, "metadata replaced");
        t.eq(await own.copyTo("/absent", target, opts), "missing", "absent path");
        t.eq(await entryOf(target, "/absent"), undefined, "nothing written for absent path");
      },
    },
    {
      name: "S9 an openAt copy cannot writeStream but can readRange",
      async run(world, t) {
        const { a, own } = await pair(world, t);
        await own.put("/o", bytes("version-bytes"));
        const [e, copy] = await a.store.openAt(own.key, own.version(), { timeoutMs: 2_000 });
        t.noErr([e], "openAt");
        if (!copy) throw new Error("openAt returned no drive");
        let threw = false;
        try {
          copy.writeStream("/w");
        } catch {
          threw = true;
        }
        t.ok(threw, "writeStream throws on openAt copy");
        t.eq(await copy.has("/o"), true, "has on openAt copy");
        const r = await copy.readRange("/o", { start: 0, end: 6, timeoutMs: 2_000 });
        t.eq(r.kind, "open", "readRange works");
        if (r.kind === "open") t.ok(same(await collect(r.stream), bytes("version")), "range bytes");
      },
    },
    {
      name: "S10 a follower opens by key, downloads the file as here, then has it",
      async run(world, t) {
        const { own, remote } = await pair(world, t);
        await own.put("/f", bytes("follow-bytes"));
        await eventually(
          () => paths(remote),
          (found) => found.includes("/f"),
          "entry replicated",
        );
        t.eq(await remote.download("/f", { timeoutMs: 2_000 }), "here", "downloaded");
        t.eq(await remote.has("/f"), true, "has after download");
        await sleep(0);
      },
    },
  ];
}
