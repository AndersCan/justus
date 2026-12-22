import { randomBytes } from "node:crypto";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { openDriveWriter, sweepOpenWrite } from "../src/adapters/drive-writer.ts";
import { writePoster } from "../src/video/add-video.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

const BLOCK = 64 * 1024;
const stores: any[] = [];

afterEach(async () => {
  for (const store of stores.splice(0)) await store.close().catch(() => undefined);
});

async function openDrive(dir: string) {
  const store: any = new Corestore(dir);
  stores.push(store);
  const drive: any = new Hyperdrive(store.session());
  await drive.ready();
  const { core } = await drive.getBlobs();
  return { dir, store, drive, core };
}

const freshDrive = () => openDrive(makeTmpDir("writer-"));

type Opened = Awaited<ReturnType<typeof openDrive>>;

/** Leaves the open writes where they are and opens the drive again, as a start after a kill does. */
async function restart({ dir, store }: Opened): Promise<Opened> {
  await store.close();
  return openDrive(dir);
}

function diskFull(): Promise<never> {
  return Promise.reject(new Error("No space left on device"));
}

/** Makes one call of `target[method]` fail, counting from now. */
function breakCall(target: any, method: string, call: number): void {
  const real = target[method];
  let calls = 0;
  target[method] = (...args: unknown[]) =>
    ++calls === call ? diskFull() : real.apply(target, args);
}

async function writeFile(drive: any, path: string, bytes: Buffer): Promise<void> {
  const writer = openDriveWriter(drive, { path });
  await writer.write(bytes);
  await writer.end();
}

/** How many blocks are on disk that no entry names: space nothing would ever give back. */
async function lostBlocks({ drive, core }: Opened): Promise<number> {
  const named = new Set<number>();
  for await (const { value } of drive.list("/")) {
    for (let at = 0; at < value.blob.blockLength; at++) named.add(value.blob.blockOffset + at);
  }
  let lost = 0;
  for (let index = 0; index < core.length; index++) {
    if (!named.has(index) && (await core.has(index))) lost++;
  }
  return lost;
}

async function expectFile(drive: any, path: string, bytes: Buffer): Promise<void> {
  const got = await drive.get(path, { wait: false });
  expect(got.equals(bytes), `${path} is whole`).toBe(true);
}

/** A put that hangs because the lock was never freed fails here, not at the test's time limit. */
async function expectPutWorks(drive: any): Promise<void> {
  const put = drive.put("/after.jpg", randomBytes(10)).then(() => "written");
  const hung = new Promise((resolve) => setTimeout(resolve, 3000, "hung"));
  expect(await Promise.race([put, hung])).toBe("written");
}

describe("a write that fails", () => {
  it("leaves a photo added while its entry was being written alone", async () => {
    const opened = await freshDrive();
    const { drive, core } = opened;
    const writer = openDriveWriter(drive, { path: "/clip.mp4" });
    await writer.write(randomBytes(BLOCK * 20));
    const photo = randomBytes(BLOCK * 3);
    drive.putEntry = async () => {
      await drive.put("/photo.jpg", photo);
      return diskFull();
    };
    await expect(writer.end()).rejects.toThrow("No space");

    await expectFile(drive, "/photo.jpg", photo);
    expect(await drive.entry("/clip.mp4")).toBe(null);
    expect(core.length).toBe(23);
    expect(await lostBlocks(opened)).toBe(0);
  });

  it("frees the drive when the clear of an abort fails too, and is swept later", async () => {
    const opened = await freshDrive();
    const { drive, core } = opened;
    const writer = openDriveWriter(drive, { path: "/clip.mp4" });
    await writer.write(randomBytes(BLOCK * 20));
    breakCall(core, "clear", 1);
    await expect(writer.abort()).rejects.toThrow("No space");
    await writer.abort();
    await expectPutWorks(drive);

    const again = await restart(opened);
    expect(await sweepOpenWrite(again.drive)).toBe(16);
    expect(await lostBlocks(again)).toBe(0);
  });

  it("frees the drive when the entry and the clear both fail", async () => {
    const opened = await freshDrive();
    const { drive, core } = opened;
    const writer = openDriveWriter(drive, { path: "/clip.mp4" });
    await writer.write(randomBytes(BLOCK * 20));
    breakCall(drive, "putEntry", 1);
    breakCall(core, "clear", 1);
    await expect(writer.end()).rejects.toThrow("No space");
    await writer.abort();
    await expectPutWorks(drive);

    const again = await restart(opened);
    expect(await sweepOpenWrite(again.drive)).toBe(20);
    expect(await lostBlocks(again)).toBe(0);
  });

  it("clears a video's poster at the next start when the app is killed in it", async () => {
    const opened = await freshDrive();
    const { drive, core } = opened;
    // The bytes are in, the entry is not: the moment of the kill.
    drive.putEntry = () => new Promise(() => {});
    drive.db.put = () => new Promise(() => {});
    void writePoster(
      { writeStream: (path) => openDriveWriter(drive, { path }) },
      { path: "/thumbs/clip.jpg", bytes: randomBytes(BLOCK * 3) },
    );
    await expect.poll(() => core.length).toBe(3);

    const again = await restart(opened);
    expect(await sweepOpenWrite(again.drive)).toBe(3);
    expect(await lostBlocks(again)).toBe(0);
  });

  it("on a closed drive rejects once, with nothing left unhandled", async () => {
    const { drive, store } = await freshDrive();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    await drive.close();
    await store.close();
    const writer = openDriveWriter(drive, { path: "/clip.mp4" });
    await expect(writer.write(randomBytes(BLOCK * 20))).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 50));
    process.off("unhandledRejection", onUnhandled);
    expect(unhandled).toEqual([]);
  });
});

type Step = { name: string; on: "core" | "drive"; method: string; call: number };
/**
 * A clip of 40 blocks is appended 16, 16 and 8 at a time, each after a save of the marker. The clip
 * holds the lock first, so these calls are its own.
 */
const steps: Step[] = [
  { name: "the first save of the marker", on: "core", method: "setUserData", call: 1 },
  { name: "a later save of the marker", on: "core", method: "setUserData", call: 2 },
  { name: "the first append", on: "core", method: "append", call: 1 },
  { name: "a later append", on: "core", method: "append", call: 2 },
  { name: "the last append", on: "core", method: "append", call: 3 },
  { name: "the entry", on: "drive", method: "putEntry", call: 1 },
];
const cases = steps.flatMap((step) => [
  { ...step, clearFails: false },
  { ...step, name: `${step.name} and then the clear`, clearFails: true },
]);

describe("two writers and a photo at once", () => {
  it.each(cases)("only the clip is lost when $name fails", async (step) => {
    const opened = await freshDrive();
    const { drive, core } = opened;
    const files = {
      "/before.jpg": randomBytes(BLOCK * 2),
      "/other.mp4": randomBytes(BLOCK * 20 + 5),
      "/photo.jpg": randomBytes(BLOCK * 3 + 7),
    };
    await drive.put("/before.jpg", files["/before.jpg"]);
    breakCall(opened[step.on], step.method, step.call);
    if (step.clearFails) breakCall(core, "clear", 1);

    const clip = writeFile(drive, "/clip.mp4", randomBytes(BLOCK * 40));
    while (!drive.blobs.locked) await new Promise((resolve) => setImmediate(resolve));
    const other = writeFile(drive, "/other.mp4", files["/other.mp4"]);
    const photo = drive.put("/photo.jpg", files["/photo.jpg"]);
    await expect(clip).rejects.toThrow("No space");
    await Promise.all([other, photo]);

    if (!step.clearFails) expect(await lostBlocks(opened)).toBe(0);
    const again = await restart(opened);
    await sweepOpenWrite(again.drive);
    expect(await lostBlocks(again)).toBe(0);
    expect(await again.drive.entry("/clip.mp4")).toBe(null);
    for (const [path, bytes] of Object.entries(files)) await expectFile(again.drive, path, bytes);
  });
});

describe("the sweep when a drive opens", () => {
  it("clears a write that had waited for another one when the app was killed", async () => {
    const opened = await freshDrive();
    const { drive } = opened;
    const first = openDriveWriter(drive, { path: "/first.mp4" });
    const bytes = randomBytes(BLOCK * 20);
    await first.write(bytes);
    const second = openDriveWriter(drive, { path: "/second.mp4" });
    const waiting = second.write(randomBytes(BLOCK * 40));
    await first.end();
    await waiting;

    const again = await restart(opened);
    expect(await lostBlocks(again)).toBe(32);
    expect(await sweepOpenWrite(again.drive)).toBe(32);
    expect(await lostBlocks(again)).toBe(0);
    await expectFile(again.drive, "/first.mp4", bytes);
    expect(await sweepOpenWrite(again.drive)).toBe(0);
  });

  it("clears what kills left and spares a write under way", async () => {
    let opened = await freshDrive();
    for (const path of ["/a.mp4", "/b.mp4"]) {
      await openDriveWriter(opened.drive, { path }).write(randomBytes(BLOCK * 16));
      opened = await restart(opened);
    }
    expect(await lostBlocks(opened)).toBe(32);

    const { drive } = opened;
    const bytes = randomBytes(BLOCK * 40);
    const writer = openDriveWriter(drive, { path: "/clip.mp4" });
    await writer.write(bytes.subarray(0, BLOCK * 20));
    const swept = [await sweepOpenWrite(drive), await sweepOpenWrite(drive)];
    await writer.write(bytes.subarray(BLOCK * 20));
    const sweeping = sweepOpenWrite(drive);
    await writer.end();
    expect([...swept, await sweeping]).toEqual([32, 0, 0]);
    await expectFile(drive, "/clip.mp4", bytes);
    expect(await lostBlocks(opened)).toBe(0);
  });

  it("keeps a stored file whose marker could not be removed", async () => {
    const opened = await freshDrive();
    const bytes = randomBytes(BLOCK * 20);
    const writer = openDriveWriter(opened.drive, { path: "/clip.mp4" });
    await writer.write(bytes);
    // The last append saves the marker once more; the save after it is the removal.
    breakCall(opened.core, "setUserData", 2);
    await writer.end();

    const again = await restart(opened);
    expect(await sweepOpenWrite(again.drive)).toBe(0);
    await expectFile(again.drive, "/clip.mp4", bytes);
  });

  it("keeps a photo that took the blocks a failed append had asked for", async () => {
    const opened = await freshDrive();
    const { drive, core } = opened;
    breakCall(core, "append", 1);
    // The save after the claim fails too, so the marker keeps naming the 16 blocks.
    breakCall(core, "setUserData", 2);
    await expect(writeFile(drive, "/clip.mp4", randomBytes(BLOCK * 40))).rejects.toThrow(
      "No space",
    );
    const photo = randomBytes(BLOCK * 3);
    await drive.put("/photo.jpg", photo);

    const again = await restart(opened);
    expect(await sweepOpenWrite(again.drive)).toBe(0);
    await expectFile(again.drive, "/photo.jpg", photo);
  });

  it("starts over from a marker it cannot read", async () => {
    const { drive, core } = await freshDrive();
    await core.setUserData("justus/open-writes", Buffer.from("[{"));
    expect(await sweepOpenWrite(drive)).toBe(0);
    await writeFile(drive, "/clip.mp4", randomBytes(BLOCK * 20));
    expect((await drive.get("/clip.mp4")).length).toBe(BLOCK * 20);
  });
});
