import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { isTimeout } from "../src/ports/drive-timeout.ts";

const dirs: string[] = [];
const stores: Pick<HyperDriveStore, "close">[] = [];

afterEach(async () => {
  await Promise.allSettled(stores.splice(0).map((store) => store.close()));
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function newDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "partly-here-"));
  dirs.push(dir);
  return dir;
}

function holderStore(): HyperDriveStore {
  const holder = createHyperDriveStore(newDir());
  stores.push(holder);
  return holder;
}

/** The blocks of the index, and how many blocks of the files' bytes, that a phone got before it lost its connection. */
interface Arrived {
  index: number[];
  bytes: number;
}

/** The drive on a phone that lost its connection to `holder` when only `arrived` had come. */
async function cutOff(holder: HyperDriveStore, options: { own: Drive; arrived: Arrived }) {
  const { own, arrived } = options;
  const dir = newDir();
  const before: any = new Corestore(dir);
  const near: any = holder.replicate(true);
  const far: any = before.replicate(false);
  near.pipe(far).pipe(near);
  const Hyperdrive: any = (await import("hyperdrive")).default;
  const copy = new Hyperdrive(before, Buffer.from(own.key, "hex"));
  await copy.ready();
  for (const block of [0, ...arrived.index]) await copy.core.get(block);
  const blobs = await copy.getBlobs();
  for (let block = 0; block < arrived.bytes; block++) await blobs.core.get(block);
  near.destroy();
  far.destroy();
  await copy.close();
  await before.close();

  const drives = createHyperDriveStore(dir);
  stores.push(drives);
  const [openErr, drive] = await drives.open(own.key, { timeoutMs: 5_000 });
  if (openErr) throw openErr;
  return { drives, drive };
}

async function photosOn(drive: Drive): Promise<string[]> {
  const paths: string[] = [];
  for await (const entry of drive.list("/photos", { wait: false, older: true }))
    paths.push(entry.path);
  return paths.sort();
}

/** Blocks 1 to 5 of the index: the people, two photos, then the people again and a third photo. */
async function album(holder: HyperDriveStore): Promise<Drive> {
  const own = await holder.openOwn("album");
  await own.put("/members.json", Buffer.from("ada,ben,cy"));
  await own.put("/photos/a.jpg", Buffer.from("a"));
  await own.put("/photos/b.jpg", Buffer.from("b"));
  await own.put("/members.json", Buffer.from("ada,cy"));
  await own.put("/photos/c.jpg", Buffer.from("c"));
  return own;
}

it("a phone that lost its connection halfway still shows what it had, and the rest once it is back", async () => {
  const holder = holderStore();
  const own = await album(holder);
  const { drives, drive } = await cutOff(holder, {
    own,
    arrived: { index: [1, 2, 3, 5], bytes: 3 },
  });
  expect(drive.version()).toBe(6);
  expect(await photosOn(drive)).toEqual(["/photos/a.jpg", "/photos/b.jpg"]);
  expect(await drive.readSmall("/members.json", 100)).toBe("ada,ben,cy");
  expect(await drive.readSmall("/members.json", 100, { timeoutMs: 500 })).toBe("ada,ben,cy");
  expect(await drive.readSmall("/removed.json", 100)).toBeUndefined();
  // Only the newest version can say that there is no such file.
  expect(await drive.download("/photos/c.jpg", { timeoutMs: 200 })).toBe("timedOut");

  const near: any = holder.replicate(true);
  const far: any = drives.replicate(false);
  near.pipe(far).pipe(near);
  await expect.poll(() => drive.stats().peers).toBe(1);
  expect(await drive.readSmall("/members.json", 100)).toBe("ada,cy");
  await drive.fetchIndex({ timeoutMs: 2_000 });
  expect(await photosOn(drive)).toEqual(["/photos/a.jpg", "/photos/b.jpg", "/photos/c.jpg"]);
}, 15_000);

it("a read that asks no other phone goes through the version that is here, also for a file that is not there", async () => {
  const holder = holderStore();
  const own = await album(holder);
  const arrived = { index: [1, 2, 3, 5], bytes: 3 };
  const { drives, drive } = await cutOff(holder, { own, arrived });
  const other = await cutOff(holder, { own, arrived });
  // Connected to a phone that never sends the rest.
  const near: any = other.drives.replicate(true);
  const far: any = drives.replicate(false);
  near.pipe(far).pipe(near);
  await expect.poll(() => drive.stats().peers).toBe(1);
  const started = Date.now();
  const options = { timeoutMs: 3_000, wait: false } as const;
  const read = {
    members: await drive.readSmall("/members.json", 100, options),
    removed: await drive.readSmall("/removed.json", 100, options),
  };
  expect({ ...read, isAtOnce: Date.now() - started < 1_000 }).toEqual({
    members: "ada,ben,cy",
    removed: undefined,
    isAtOnce: true,
  });
}, 15_000);

it("a copy at a version that never came whole shows the newest one before it that did, and nothing later", async () => {
  const holder = holderStore();
  const own = await album(holder);
  await own.put("/photos/d.jpg", Buffer.from("d"));
  const arrived = { index: [1, 2, 3, 5, 6], bytes: 3 };
  const { drives, drive } = await cutOff(holder, { own, arrived });
  const [openErr, copy] = await drives.openAt(own.key, 6, { timeoutMs: 1_000 });
  if (openErr) throw openErr;
  const started = Date.now();
  const picture = await copy.readRange("/photos/a.jpg", { start: 0, end: 0, timeoutMs: 3_000 });
  if (picture.kind === "open") picture.stream.destroy();
  const members = await copy.readSmall("/members.json", 100, { timeoutMs: 3_000, wait: false });
  const read = { photos: await photosOn(copy), picture: picture.kind, members };
  const isWhole = await copy.wholeHere("/photos/a.jpg", { bytes: 1 });
  expect({ ...read, isWhole, isAtOnce: Date.now() - started < 1_000 }).toEqual({
    photos: ["/photos/a.jpg", "/photos/b.jpg"],
    picture: "open",
    members: "ada,ben,cy",
    isWhole: "here",
    isAtOnce: true,
  });
  await drives.release(copy);

  // The missing part comes: the copy has it too, but not what came after its version.
  const near: any = holder.replicate(true);
  const far: any = drives.replicate(false);
  near.pipe(far).pipe(near);
  await expect.poll(() => drive.stats().peers).toBe(1);
  await drive.fetchIndex({ timeoutMs: 2_000 });
  const [againErr, again] = await drives.openAt(own.key, 6, { timeoutMs: 1_000 });
  if (againErr) throw againErr;
  expect(await photosOn(again)).toEqual(["/photos/a.jpg", "/photos/b.jpg", "/photos/c.jpg"]);
  await drives.release(again);
}, 15_000);

it("a small file whose newest bytes never came reads as it was before", async () => {
  const holder = holderStore();
  const own = await album(holder);
  const { drive } = await cutOff(holder, { own, arrived: { index: [1, 2, 3, 4, 5], bytes: 3 } });
  expect(await drive.readSmall("/members.json", 100)).toBe("ada,ben,cy");
  expect(await photosOn(drive)).toEqual(["/photos/a.jpg", "/photos/b.jpg", "/photos/c.jpg"]);
}, 15_000);

it.each([
  { missing: "its bytes", index: [1, 2, 3, 4, 5] },
  { missing: "a part of the index", index: [1, 2, 3, 5] },
])(
  "a read of the newest version alone does not wait with nobody online: $missing",
  async (part) => {
    const holder = holderStore();
    const own = await album(holder);
    const { drive } = await cutOff(holder, { own, arrived: { index: part.index, bytes: 3 } });
    const started = Date.now();
    const read = drive.readSmall("/members.json", 100, { timeoutMs: 5_000, older: false });
    const outcome = await read.catch(isTimeout);
    expect({ outcome, isAtOnce: Date.now() - started < 1_000 }).toEqual({
      outcome: true,
      isAtOnce: true,
    });
  },
);

it("a block no longer needed does not hold back the newest version", async () => {
  const holder = holderStore();
  const own = await album(holder);
  await own.put("/members.json", Buffer.from("ada"));
  const { drive } = await cutOff(holder, { own, arrived: { index: [2, 3, 5, 6], bytes: 6 } });
  expect(await drive.readSmall("/members.json", 100)).toBe("ada");
  expect(await photosOn(drive)).toEqual(["/photos/a.jpg", "/photos/b.jpg", "/photos/c.jpg"]);
}, 15_000);

it("says of each photo whether it is here while a part of the index is missing, and clears by that", async () => {
  const holder = holderStore();
  const own = await album(holder);
  const { drive } = await cutOff(holder, { own, arrived: { index: [1, 2, 5], bytes: 3 } });
  function photo(name: string) {
    return drive.wholeHere(`/photos/${name}.jpg`, { bytes: 1 });
  }
  // The entry of b was in the missing part; its bytes are here all the same.
  expect(await Promise.all(["a", "b", "c"].map(photo))).toEqual(["here", "unknown", "notHere"]);
  expect(await drive.wholeHere("/photos/a.jpg", { bytes: 2 })).toBe("unknown");
  expect(await drive.wholeHere("/photos/none.jpg", { bytes: 1 })).toBe("unknown");

  const wait = { timeoutMs: 1_000 };
  await expect(drive.clearWhenIdle("/photos/b.jpg", wait)).rejects.toSatisfy(isTimeout);
  await expect(drive.sentWithin("/photos/b.jpg", 1_000)).rejects.toSatisfy(isTimeout);
  expect(await drive.bytesHere("/photos/a.jpg")).toBe(1);
  expect(await drive.clearWhenIdle("/photos/a.jpg", wait)).toBe("cleared");
  expect(await photo("a")).toBe("notHere");
  expect(await drive.bytesHere("/photos/a.jpg")).toBe(0);
}, 15_000);

it("says that a photo the newest version no longer has is not here", async () => {
  const holder = holderStore();
  const own = await album(holder);
  await own.del("/photos/a.jpg");
  const { drive } = await cutOff(holder, {
    own,
    arrived: { index: [1, 2, 3, 4, 5, 6], bytes: 3 },
  });
  expect(await drive.wholeHere("/photos/a.jpg", { bytes: 1 })).toBe("notHere");
  expect(await drive.wholeHere("/photos/b.jpg", { bytes: 1 })).toBe("here");
}, 15_000);
