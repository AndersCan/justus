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

interface CopyOptions {
  /** The only block of the file index that arrived before the holder's phone went off. */
  block: number;
}

/** A copy of a drive with one small file, whose phone went off before more than one block of it arrived. */
async function copyWith(path: string, options: CopyOptions) {
  const { block } = options;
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
  await core.get(block);
  expect(await core.has(block === 0 ? 1 : 0)).toBe(false);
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
  // Block 1 is the file's entry; block 0 says where the bytes of files are.
  const drive = await copyWith("/device.json", { block: 1 });
  expect(await drive.readSmall("/device.json", 1024, { timeoutMs: 200 })).toBeUndefined();
}, 10_000);

it("a read with a limit ends in time while another read of the same file waits without one", async () => {
  const drive = await copyWith("/device.json", { block: 0 });
  let isEndlessDone = false;
  void drive
    .readSmall("/device.json", 1024)
    .catch(() => {})
    .finally(() => (isEndlessDone = true));
  await new Promise((resolve) => setTimeout(resolve, 50));

  const read = drive.readSmall("/device.json", 1024, { timeoutMs: 200 });
  await expect(read).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
  // The waiting read keeps nobody else waiting: the file's bytes are not here, and that is known at once.
  expect(await drive.has("/device.json")).toBe(false);
  async function listed(): Promise<string[]> {
    const paths: string[] = [];
    for await (const entry of drive.list("/", { wait: false })) paths.push(entry.path);
    return paths;
  }
  await expect(listed()).rejects.toThrow();
  expect(isEndlessDone).toBe(false);
}, 15_000);
