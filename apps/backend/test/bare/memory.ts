/**
 * Memory a 300 MB file costs under Bare, one step per process, since the peak only means something
 * in a fresh one. Started by `scripts/test-memory.ts` as `bare <bundle> dir=<scratch> step=<name>`.
 * Linux only: the peak comes from /proc.
 */
import fs from "bare-fs";
import crypto from "bare-crypto";
import { createHyperDriveStore } from "../../src/adapters/hyper-drive-store.ts";
import { copyEarlierAdmin, copyOwnEntries } from "../../src/albums/move.ts";
import { holdPhotos } from "../../src/albums/handover.ts";
import { copyAlbumEntries } from "../../src/rotate-album.ts";
import type { Drive } from "../../src/ports/drive-store.ts";

declare const Bare: { argv: string[]; exit(code?: number): never };

const MB = 1024 * 1024;
const FILE_MB = 300;
const PATH = "/photos/clip.mp4";

function arg(name: string): string {
  const found = Bare.argv.find((a) => a.startsWith(`${name}=`));
  if (!found) throw new Error(`missing ${name}=`);
  return found.slice(name.length + 1);
}

function statusMb(field: "VmRSS" | "VmHWM"): number {
  const text = fs.readFileSync("/proc/self/status", "utf8") as string;
  return Number(new RegExp(`${field}:\\s+(\\d+) kB`).exec(text)?.[1]) / 1024;
}

const dir = arg("dir");
const step = arg("step");

function storeIn(name: string) {
  fs.mkdirSync(`${dir}/${name}`, { recursive: true });
  return createHyperDriveStore(`${dir}/${name}`);
}

async function writeFile(drive: Drive): Promise<void> {
  const writer = drive.writeStream(PATH, { metadata: { name: "clip.mp4" } });
  const piece = Buffer.alloc(MB);
  for (let i = 0; i < FILE_MB; i++) {
    crypto.randomFillSync(piece);
    await writer.write(piece);
  }
  await writer.end();
}

const albumKey = Buffer.alloc(32, 1);
const newKey = Buffer.alloc(32, 2);

/** Each step gives the work to measure, everything it needs already open. */
const steps: Record<string, () => Promise<() => Promise<unknown>>> = {
  async write() {
    const drive = await storeIn("a").openOwn("folder/old", { albumKey });
    return () => writeFile(drive);
  },
  async remove() {
    const store = storeIn("a");
    const from = await store.openOwn("folder/old", { albumKey });
    const to = await store.openOwn("folder/new", { albumKey: newKey });
    return () => copyAlbumEntries(from, to);
  },
  async follow() {
    const store = storeIn("a");
    const from = await store.openOwn("folder/old", { albumKey });
    const to = await store.openOwn("folder/followed", { albumKey: newKey });
    return () => copyOwnEntries(from, to, new Set());
  },
  async earlierAdmin() {
    const store = storeIn("a");
    const from = await store.openOwn("folder/old", { albumKey });
    const to = await store.openOwn("folder/copy", { albumKey: newKey });
    return () => copyEarlierAdmin(from, to, new Set());
  },
  /** Both phones run in this process, so the number covers sending and receiving. */
  async handover() {
    const sender = storeIn("a");
    const own = await sender.openOwn("folder/old", { albumKey });
    const receiver = storeIn("b");
    const [error, copy] = await receiver.open(own.key, { timeoutMs: 5_000, albumKey });
    if (error) throw error;
    const out = sender.replicate(true) as any;
    out.pipe(receiver.replicate(false)).pipe(out);
    while (copy.version() < own.version()) {
      await copy.update();
      // An update with no peer yet resolves at once: give the connection a turn.
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return async () => {
      const [failed] = await holdPhotos(copy, { hash: (text) => text, timeoutMs: 30_000 });
      if (failed) throw new Error(failed.message);
      if (!(await copy.has(PATH))) throw new Error("the file is not here");
    };
  },
};

const work = await steps[step]!();
fs.writeFileSync("/proc/self/clear_refs", "5");
const before = statusMb("VmRSS");
const started = Date.now();
await work();
console.log(
  JSON.stringify({
    step,
    before: Math.round(before),
    peak: Math.round(statusMb("VmHWM")),
    added: Math.round(statusMb("VmHWM") - before),
    ms: Date.now() - started,
  }),
);
Bare.exit(0);
