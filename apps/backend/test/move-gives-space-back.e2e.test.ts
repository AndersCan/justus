/** A move that fails, or is cut short, gives back the disk space of the copy it made. */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import { expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { moveAlbum } from "../src/albums/move.ts";

const PHOTO_MB = 30;

/** Megabytes on disk once the engine has dropped what was deleted. */
async function sizeOf(dir: string): Promise<number> {
  const store = new Corestore(dir);
  await store.ready();
  await store.storage.compact();
  await store.close();
  return Number(execFileSync("du", ["-sm", dir]).toString().split("\t")[0]);
}

it("does not grow the disk with each failed move", async () => {
  const dir = mkdtempSync(join(tmpdir(), "justus-move-"));
  const albumKey = Buffer.alloc(32, 1);
  const first = createHyperDriveStore(dir);
  const album = await first.openOwn("folder/x", { albumKey });
  await album.put("/photos/a.mp4", randomBytes(PHOTO_MB * 1024 * 1024));
  await album.put("/photos/b.mp4", randomBytes(1024));
  await first.close();
  const before = await sizeOf(dir);

  const drives = createHyperDriveStore(dir);
  const oldDrive = await drives.openOwn("folder/x", { albumKey });
  const copyTo = oldDrive.copyTo.bind(oldDrive);
  oldDrive.copyTo = async (...args: Parameters<typeof copyTo>) =>
    args[0].endsWith("b.mp4") ? "timedOut" : copyTo(...args);
  for (let attempt = 0; attempt < 3; attempt++) {
    const [keyErr, newKey] = drives.newAlbumKey();
    if (keyErr) throw keyErr;
    const [err] = await moveAlbum(
      { drives, log: () => {} },
      {
        record: { id: "x", name: "X" },
        oldDrive,
        remaining: { members: {}, viewers: {} },
        device: () => Promise.resolve(Buffer.from("{}")),
        inviteCode: "c",
        albumKey: { id: "0".repeat(16), key: "01".repeat(32) },
        newKey,
      },
    );
    expect(err?.kind).toBe("rotate-failed");
  }
  await drives.close();
  expect((await sizeOf(dir)) - before).toBeLessThan(PHOTO_MB / 2);
}, 60_000);

it("deletes a drive an earlier start left behind, by its key", async () => {
  const dir = mkdtempSync(join(tmpdir(), "justus-move-"));
  const albumKey = Buffer.alloc(32, 2);
  const killed = createHyperDriveStore(dir);
  const target = await killed.openOwn("folder/x/m1", { albumKey });
  await target.put("/photos/a.mp4", randomBytes(PHOTO_MB * 1024 * 1024));
  await killed.close();
  const drives = createHyperDriveStore(dir);
  const [openErr] = await drives.open(target.key, { timeoutMs: 5_000, albumKey });
  expect(openErr).toBeNull();
  await drives.purge(target.key);
  await drives.close();
  expect(await sizeOf(dir)).toBeLessThan(PHOTO_MB / 2);
}, 60_000);
