import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { copyEarlierAdmin } from "../src/albums/move.ts";

const dirs: string[] = [];
const stores: Pick<HyperDriveStore, "close">[] = [];

afterEach(async () => {
  await Promise.allSettled(stores.splice(0).map((store) => store.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function newDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "earlier-admin-"));
  dirs.push(dir);
  return dir;
}

/** A copy of a drive with 40 photos whose holder went off when only the first and the last block of its index had arrived. */
async function partOfIndex() {
  const holder = createHyperDriveStore(newDir());
  stores.push(holder);
  const own = await holder.openOwn("album");
  for (let photo = 10; photo < 50; photo++)
    await own.put(`/photos/${photo}.jpg`, Buffer.from(`photo ${photo}`));

  const dir = newDir();
  const before: any = new Corestore(dir);
  const near: any = holder.replicate(true);
  const far: any = before.replicate(false);
  near.pipe(far).pipe(near);
  const core = before.get({ key: Buffer.from(own.key, "hex") });
  await core.get(0);
  await core.get(core.length - 1);
  near.destroy();
  far.destroy();
  await before.close();

  const drives = createHyperDriveStore(dir);
  stores.push(drives);
  const [openErr, drive] = await drives.open(own.key, { timeoutMs: 5_000 });
  if (openErr) throw openErr;
  return { drive, to: await drives.openOwn("copy") };
}

it("the copy of an earlier Admin's drive ends when her phone is off and part of its list is missing", async () => {
  const { drive, to } = await partOfIndex();
  const [copyErr] = await copyEarlierAdmin(drive, to, new Set());
  expect(copyErr?.kind).toBe("copy-incomplete");
}, 20_000);
