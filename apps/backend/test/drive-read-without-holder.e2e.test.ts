import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";

const dirs: string[] = [];
const stores: Pick<HyperDriveStore, "close">[] = [];

afterEach(async () => {
  await Promise.allSettled(stores.splice(0).map((store) => store.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function newDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "no-holder-"));
  dirs.push(dir);
  return dir;
}

/** A copy that knows the file's entry, but not the block that says where the bytes of files are: its phone went off in between. */
async function copyWithEntryOnly(path: string) {
  const holder = createHyperDriveStore(newDir());
  stores.push(holder);
  const own = await holder.openOwn("album");
  await own.put(path, Buffer.from("{}"));

  const dir = newDir();
  const before: any = new Corestore(dir);
  const near: any = holder.replicate(true);
  const far: any = before.replicate(false);
  near.pipe(far).pipe(near);
  const core = before.get({ key: Buffer.from(own.key, "hex") });
  await core.get(1);
  expect(await core.has(0)).toBe(false);
  near.destroy();
  far.destroy();
  await before.close();

  const drives = createHyperDriveStore(dir);
  stores.push(drives);
  const [openErr, drive] = await drives.open(own.key, { timeoutMs: 5_000 });
  if (openErr) throw openErr;
  return drive;
}

it("a small file whose phone went off before its bytes could be found reads as missing in time", async () => {
  const drive = await copyWithEntryOnly("/device.json");
  expect(await drive.readSmall("/device.json", 1024, { timeoutMs: 200 })).toBeUndefined();
}, 10_000);
