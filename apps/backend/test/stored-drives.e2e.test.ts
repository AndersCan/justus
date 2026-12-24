import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import type { StoredDrive } from "../src/ports/drive-store.ts";
import { trackTmpPath } from "./tmp-dirs.ts";

async function keysUnder(drives: HyperDriveStore, albumKey: Uint8Array): Promise<string[]> {
  return (await drives.drivesUnder(albumKey)).map((drive: StoredDrive) => drive.key);
}

it("finds the drives of one album on the disk, open or not", async () => {
  const dir = trackTmpPath(mkdtempSync(join(tmpdir(), "justus-stored-")));
  const trip = new Uint8Array(32).fill(1);
  const other = new Uint8Array(32).fill(2);
  const first = createHyperDriveStore(dir);
  await first.ready();
  const keys: string[] = [];
  for (const [namespace, albumKey] of [
    ["a", trip],
    ["b", trip],
    ["c", other],
    ["d", undefined],
  ] as const) {
    const drive = await first.openOwn(namespace, { albumKey });
    await drive.put("/photo", Buffer.from("hyperbee is only the name of a photo here"));
    keys.push(drive.key);
  }
  expect((await keysUnder(first, trip)).toSorted()).toEqual(keys.slice(0, 2).toSorted());
  await first.close();

  const again = createHyperDriveStore(dir);
  await again.ready();
  expect((await keysUnder(again, trip)).toSorted()).toEqual(keys.slice(0, 2).toSorted());
  expect(await keysUnder(again, other)).toEqual([keys[2]]);
  // Still opens for use afterwards.
  const [error] = await again.open(keys[0], { timeoutMs: 2_000, albumKey: trip });
  expect(error).toBeNull();
  // Deletes them for good, also the one that was never opened in this run.
  await Promise.all(keys.slice(0, 2).map((key) => again.purge(key, { albumKey: trip })));
  expect(await keysUnder(again, trip)).toEqual([]);
  expect(await keysUnder(again, other)).toEqual([keys[2]]);
  await again.close();
});

it("tells this phone's own drives from the others', also after a restart", async () => {
  const albumKey = new Uint8Array(32).fill(1);
  const [here, there] = ["here", "there"].map((name) =>
    trackTmpPath(mkdtempSync(join(tmpdir(), `justus-stored-${name}-`))),
  );
  const [first, other] = [createHyperDriveStore(here), createHyperDriveStore(there)];
  await Promise.all([first.ready(), other.ready()]);
  const mine = await first.openOwn("ask/1", { albumKey });
  const theirs = await other.openOwn("ask/1", { albumKey });
  await Promise.all([mine, theirs].map((drive) => drive.put("/photo", Buffer.from("a photo"))));
  const [near, far]: any[] = [first.replicate(true), other.replicate(false)];
  near.pipe(far).pipe(near);
  const [error, copy] = await first.open(theirs.key, { timeoutMs: 5_000, albumKey });
  if (error) throw error;
  await expect.poll(() => copy.readSmall("/photo", 100), { timeout: 5_000 }).toBe("a photo");
  near.destroy();
  far.destroy();
  await Promise.all([first.close(), other.close()]);

  const again = createHyperDriveStore(here);
  await again.ready();
  const found = await again.drivesUnder(albumKey);
  expect(found).toHaveLength(2);
  expect(found).toContainEqual({ key: mine.key, isOwn: true });
  expect(found).toContainEqual({ key: theirs.key, isOwn: false });
  await again.close();
});
