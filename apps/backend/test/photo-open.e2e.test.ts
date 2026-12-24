/** Opening a photo off another phone's real drive while that phone is away or only partly heard. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { openPhoto } from "../src/photos/spool-photo.ts";
import type { Drive, RangeStream } from "../src/ports/drive-store.ts";

const MEGABYTE = 1024 * 1024;
const undo: Array<() => unknown> = [];
afterEach(async () => {
  for (const run of undo.splice(0).reverse()) await run();
});

function dir(): string {
  const made = mkdtempSync(join(tmpdir(), "justus-open-"));
  undo.push(() => rmSync(made, { recursive: true, force: true }));
  return made;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function newStore() {
  const store = createHyperDriveStore(dir());
  undo.push(() => store.close());
  return store;
}

/** Connects two phones; the returned function parts them. */
function connect(holder: any, near: any): () => void {
  const toNear = holder.replicate(true);
  const toHolder = near.replicate(false);
  for (const stream of [toNear, toHolder]) stream.on("error", () => {});
  toNear.pipe(toHolder).pipe(toNear);
  function part() {
    toNear.destroy();
    toHolder.destroy();
  }
  undo.push(part);
  return part;
}

function opened(drive: Drive, path: string): Promise<RangeStream | "empty"> {
  return openPhoto(
    { readRange: (range) => drive.readRange(path, range) },
    { maxBytes: 50 * MEGABYTE, waitMs: 30_000, isWanted: () => true },
  );
}

async function bytesOf(stream: RangeStream | "empty"): Promise<number> {
  let bytes = 0;
  if (stream !== "empty") for await (const chunk of stream) bytes += chunk.byteLength;
  return bytes;
}

it("a photo that is here opens at once when a connected phone names a list it does not have", async () => {
  const cores: any = new Corestore(dir());
  undo.push(() => cores.close());
  const own: any = new Hyperdrive(cores);
  await own.ready();
  await own.put("/photos/a.jpg", randomBytes(300_000));
  await own.put("/photos/b.jpg", randomBytes(100));
  const near = newStore();
  const part = connect(cores, near);
  const [openErr, drive] = await near.open(own.key.toString("hex"), { timeoutMs: 5_000 });
  if (openErr) throw openErr;
  await expect.poll(() => drive.version(), { timeout: 5_000 }).toBe(own.version);
  await drive.fetchIndex({ timeoutMs: 5_000 });
  expect(await drive.download("/photos/a.jpg", { timeoutMs: 5_000 })).toBe("here");
  part();
  const known = drive.version();
  await own.put("/photos/new.jpg", randomBytes(100));
  await own.core.clear(own.core.length - 1, own.core.length);
  connect(cores, near);
  await expect
    .poll(async () => (await drive.update(), drive.version()), { timeout: 5_000 })
    .toBeGreaterThan(known);
  const listed: string[] = [];
  for await (const entry of drive.list("/photos", { wait: false, older: true }))
    listed.push(entry.path);
  expect(listed).toEqual(["/photos/a.jpg", "/photos/b.jpg"]);

  const started = performance.now();
  expect(await bytesOf(await opened(drive, "/photos/a.jpg"))).toBe(300_000);
  expect(performance.now() - started).toBeLessThan(2_000);
}, 40_000);

it("deleted photos are cleared while a half-arrived photo waits, and it completes when its phone is back", async () => {
  const holder = newStore();
  const near = newStore();
  const own = await holder.openOwn("x");
  await own.put("/photos/half.jpg", randomBytes(5 * MEGABYTE));
  await own.put("/photos/gone.jpg", randomBytes(MEGABYTE));
  const part = connect(holder, near);
  const [openErr, drive] = await near.open(own.key, { timeoutMs: 5_000 });
  if (openErr) throw openErr;
  await expect.poll(() => drive.version(), { timeout: 5_000 }).toBe(own.version());
  await drive.download("/photos/gone.jpg", { timeoutMs: 5_000 });
  const start = { start: 0, end: 500_000, timeoutMs: 5_000 };
  const read = await drive.readRange("/photos/half.jpg", start);
  if (read.kind !== "open") throw new Error(read.kind);
  await bytesOf(read.stream);
  await own.del("/photos/gone.jpg");
  await expect.poll(() => drive.version(), { timeout: 5_000 }).toBe(own.version());
  await drive.fetchIndex({ timeoutMs: 5_000 });
  part();
  await sleep(200);

  const whole = bytesOf(await opened(drive, "/photos/half.jpg"));
  await sleep(300);
  const [clearErr, cleared] = await drive.clearDeleted({ timeoutMs: 300 });
  expect(clearErr).toBeNull();
  expect([...(cleared?.paths ?? [])]).toEqual(["/photos/half.jpg"]);
  connect(holder, near);
  expect(await whole).toBe(5 * MEGABYTE);
}, 40_000);
