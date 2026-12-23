/** A photo the Admin deleted leaves a kept copy of a drive, though part of that drive's index never arrived. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";

const dirs: string[] = [];
const stores: HyperDriveStore[] = [];
afterEach(async () => {
  await Promise.allSettled(stores.splice(0).map((store) => store.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function newStore(): HyperDriveStore {
  const dir = mkdtempSync(join(tmpdir(), "kept-copy-"));
  dirs.push(dir);
  const store = createHyperDriveStore(dir);
  stores.push(store);
  return store;
}

it("clears the deleted photo with nobody connected, and leaves the other", async () => {
  const adder = newStore();
  const own = await adder.openOwn("album");
  await own.put("/held.json", randomBytes(100));
  for (const id of ["p1", "p2"]) {
    await own.put(`/photos/${id}.jpg`, randomBytes(300_000));
    await own.put(`/thumbs/${id}.jpg`, randomBytes(30_000));
  }
  for (let change = 0; change < 5; change++) await own.put("/held.json", randomBytes(100));
  const holder = newStore();
  const near: any = adder.replicate(true);
  const far: any = holder.replicate(false);
  near.pipe(far).pipe(near);
  const [openError, kept] = await holder.openAt(own.key, own.version(), { timeoutMs: 5_000 });
  if (openError) throw openError;
  for (const id of ["p1", "p2"]) {
    for (const path of [`/photos/${id}.jpg`, `/thumbs/${id}.jpg`]) {
      expect(await kept.download(path, { timeoutMs: 3_000 })).toBe("here");
    }
  }
  near.destroy();
  far.destroy();
  await expect.poll(() => kept.has("/photos/p1.jpg")).toBe(true);

  const [clearError] = (await kept.clearEveryVersion?.(["p1"], { timeoutMs: 1_000 })) ?? [];

  expect(clearError).toBeNull();
  expect(await kept.has("/photos/p1.jpg")).toBe(false);
  expect(await kept.has("/thumbs/p1.jpg")).toBe(false);
  expect(await kept.has("/photos/p2.jpg")).toBe(true);
}, 30_000);
