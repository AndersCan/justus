import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { trackTmpPath } from "./tmp-dirs.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vite-plus/test";

const ROUNDS = 12;
const tmpDirs: string[] = [];

type Piped = { pipe(to: Piped): Piped; destroy(): void };

function makeDir(prefix: string): string {
  const dir = trackTmpPath(mkdtempSync(join(tmpdir(), prefix)));
  tmpDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * A peer asks for a drive by its discovery key while the owner purges it. Opening the
 * core for the ask must not race the delete: no uncaught error may escape.
 */
it("a peer's ask for a drive being purged raises no uncaught error", async () => {
  const owner: HyperDriveStore = createHyperDriveStore(makeDir("purge-owner-"));
  const asker: HyperDriveStore = createHyperDriveStore(makeDir("purge-asker-"));
  const uncaught: string[] = [];
  function onUncaught(error: unknown) {
    uncaught.push(error instanceof Error ? error.message : String(error));
  }
  process.on("uncaughtException", onUncaught);
  process.on("unhandledRejection", onUncaught);
  try {
    for (let round = 0; round < ROUNDS; round++) {
      const drive = await owner.openOwn(`album/race-${round}`);
      await drive.put("/photo.jpg", Buffer.alloc(2000, round));
      const askerEnd = asker.replicate(true) as Piped;
      const ownerEnd = owner.replicate(false) as Piped;
      askerEnd.pipe(ownerEnd).pipe(askerEnd);
      owner.holdAsks(ownerEnd).answer();

      const opening = asker.open(drive.key, { timeoutMs: 2000 }).catch(() => undefined);
      // Vary how far the ask has got when the purge starts.
      for (let tick = 0; tick < round; tick++) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      await owner.purge(drive.key).catch(() => undefined);
      await opening;
      askerEnd.destroy();
      ownerEnd.destroy();
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(uncaught).toEqual([]);
  } finally {
    process.off("uncaughtException", onUncaught);
    process.off("unhandledRejection", onUncaught);
    await asker.close();
    await owner.close();
  }
}, 60_000);

/**
 * Two purges of one drive overlap. The first to finish must not clear the mark the
 * second still needs: no uncaught error may escape, and both purges settle.
 */
it("two overlapping purges of one drive raise no uncaught error and both settle", async () => {
  const owner: HyperDriveStore = createHyperDriveStore(makeDir("purge-overlap-"));
  const uncaught: string[] = [];
  function onUncaught(error: unknown) {
    uncaught.push(error instanceof Error ? error.message : String(error));
  }
  process.on("uncaughtException", onUncaught);
  process.on("unhandledRejection", onUncaught);
  try {
    const drive = await owner.openOwn("album/overlap");
    await drive.put("/photo.jpg", Buffer.alloc(2000, 7));
    const first = owner.purge(drive.key).then(
      () => "ok",
      () => "failed",
    );
    const second = owner.purge(drive.key).then(
      () => "ok",
      () => "failed",
    );
    const settled = await Promise.all([first, second]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(settled).toHaveLength(2);
    expect(uncaught).toEqual([]);
  } finally {
    process.off("uncaughtException", onUncaught);
    process.off("unhandledRejection", onUncaught);
    await owner.close();
  }
}, 30_000);

/**
 * A drive this store has not opened is purged by its raw core path, which marks the
 * drive's cores from the discovery key of the raw drive. Its purge must settle and
 * leave no uncaught error, with the drive reopened from disk by a fresh store.
 */
it("purging a drive this store has not opened raises no uncaught error", async () => {
  const dir = makeDir("purge-raw-");
  const first: HyperDriveStore = createHyperDriveStore(dir);
  const drive = await first.openOwn("album/raw-path");
  await drive.put("/photo.jpg", Buffer.alloc(2000, 3));
  await first.close();

  const reopened: HyperDriveStore = createHyperDriveStore(dir);
  const uncaught: string[] = [];
  function onUncaught(error: unknown) {
    uncaught.push(error instanceof Error ? error.message : String(error));
  }
  process.on("uncaughtException", onUncaught);
  process.on("unhandledRejection", onUncaught);
  try {
    await reopened.purge(drive.key);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(uncaught).toEqual([]);
  } finally {
    process.off("uncaughtException", onUncaught);
    process.off("unhandledRejection", onUncaught);
    await reopened.close();
  }
}, 30_000);

/**
 * A drive with no content yet has no blob store, so its blob core has no discovery key.
 * Purging it must still settle.
 */
it("purging a drive with no blobs yet settles", async () => {
  const owner: HyperDriveStore = createHyperDriveStore(makeDir("purge-empty-"));
  try {
    const drive = await owner.openOwn("album/empty");
    await expect(owner.purge(drive.key)).resolves.toBeUndefined();
  } finally {
    await owner.close();
  }
}, 30_000);
