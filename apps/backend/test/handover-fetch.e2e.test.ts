import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { holdPhotos } from "../src/albums/handover.ts";
const MB = 1024 * 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dirs: string[] = [];
function dir(): string {
  const made = mkdtempSync(join(tmpdir(), "handover-"));
  dirs.push(made);
  return made;
}

afterEach(() => {
  for (const made of dirs.splice(0)) rmSync(made, { recursive: true, force: true });
});

it("holdPhotos ends when the holder goes, carries on after, and clearDeleted works after a dropped read", async () => {
  const a = createHyperDriveStore(dir());
  const b = createHyperDriveStore(dir());
  const own = await a.openOwn("folder/x", { albumKey: Buffer.alloc(32, 1) });
  for (const n of ["1", "2", "3"]) await own.put(`/photos/${n}.mp4`, randomBytes(12 * MB));
  const [, copy] = await b.open(own.key, { timeoutMs: 5000, albumKey: Buffer.alloc(32, 1) });
  const link = () => {
    const x: any = a.replicate(true);
    const y: any = b.replicate(false);
    x.pipe(y).pipe(x);
    x.on("error", () => {});
    y.on("error", () => {});
    return () => (x.destroy(), y.destroy());
  };
  const cut = link();
  while (copy!.version() < own.version()) (await copy!.update(), await sleep(10));
  const opts = { hash: (t: string) => t, timeoutMs: 700 };
  const t = Date.now();
  const first = holdPhotos(copy!, opts);
  await sleep(40);
  cut();
  const [err] = await first;
  expect(Date.now() - t).toBeLessThan(5_000);
  expect(err?.kind).toBe("photo-missing");
  link();
  await sleep(200);
  const [err2, held] = await holdPhotos(copy!, { ...opts, timeoutMs: 5000 });
  expect(err2).toBe(null);
  expect(held!.photoIds).toEqual(["1", "2", "3"]);
  const r = await copy!.readRange("/photos/1.mp4", { start: 0, end: 5 * MB, timeoutMs: 500 });
  if (r.kind === "open") r.stream.destroy();
  const [clearErr, cleared] = await copy!.clearDeleted({ timeoutMs: 1000 });
  expect(clearErr).toBe(null);
  expect(cleared!.paths.size).toBe(3);
  expect(await copy!.has("/photos/1.mp4")).toBe(true);
  // An album drive closed in the middle of a copy.
  const to = await b.openOwn("folder/y");
  const copying = copy!.copyTo("/photos/2.mp4", to, { timeoutMs: 1000 }).then(
    (result: string) => result,
    (e: Error) => `threw ${e.message}`,
  );
  await sleep(5);
  await b.release(to);
  expect(await Promise.race([copying, sleep(8000).then(() => "hung")])).toMatch(/copied|threw/);
  await a.close();
  await b.close();
}, 30_000);
