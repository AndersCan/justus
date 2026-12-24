/** Reads without a limit: how long they wait for a phone, and what is left when they stop. Real Corestore and Hypercore. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";

const undo: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of undo.splice(0).reverse()) await step();
});

function store() {
  const dir = mkdtempSync(join(tmpdir(), "slow-phone-"));
  const made = createHyperDriveStore(dir);
  undo.push(async () => {
    await made.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return made;
}

/** Lets `rate` bytes through each second. */
function slowed(rate: number): Transform {
  let free = 0;
  const line: Transform = new Transform({
    highWaterMark: 1_024,
    transform(chunk, _encoding, done) {
      const now = Date.now();
      free = Math.max(now, free) + (chunk.length / rate) * 1_000;
      setTimeout(() => {
        if (!line.destroyed) line.push(chunk);
        done();
      }, free - now);
    },
  });
  return line;
}

function connect(from: any, to: any, rate = 100_000_000) {
  const near = from.replicate(true);
  const far = to.replicate(false);
  const line = slowed(rate);
  near.pipe(line).pipe(far).pipe(near);
  const ends = [near, far, line];
  for (const end of ends) end.on("error", () => {});
  function cut(): void {
    for (const end of ends) end.destroy();
  }
  undo.push(cut);
  return {
    cut,
    /** Nothing arrives until `resume`. */
    pause: () => line.unpipe(far),
    resume: () => line.pipe(far),
  };
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

it("waits for the list of removed photos while a video comes too", async () => {
  const sender = store();
  const receiver = store();
  const video = await sender.openOwn("video");
  await video.put("/v.mp4", Buffer.alloc(3_000_000, 7));
  const album = await sender.openOwn("album");
  await album.put("/device.json", Buffer.from("d"));
  await album.put("/folder.json", Buffer.from("f"));
  await album.put("/removed.json", Buffer.from("the list"));
  for (let i = 0; i < 20; i++) await album.put(`/photos/${i}.jpg`, Buffer.from("p"));
  connect(sender, receiver, 160_000);

  const [videoFailed, videoHere] = await receiver.open(video.key, { timeoutMs: 20_000 });
  if (videoFailed) throw videoFailed;
  await expect.poll(() => videoHere.version(), { timeout: 20_000 }).toBeGreaterThan(1);
  videoHere.download("/v.mp4", { timeoutMs: 60_000 }).catch(() => {});
  await pause(1_500);
  const [albumFailed, albumHere] = await receiver.open(album.key, { timeoutMs: 30_000 });
  if (albumFailed) throw albumFailed;
  await expect.poll(() => albumHere.version(), { timeout: 30_000 }).toBeGreaterThan(1);

  expect(await albumHere.readSmall("/removed.json", 1_000)).toBe("the list");
}, 90_000);

it("asks for nothing any more once a read has given up", async () => {
  const [holder, other, reader] = [store(), store(), store()];
  const album = await holder.openOwn("album");
  await album.put("/device.json", Buffer.from("d"));
  await album.put("/removed.json", Buffer.from("the list"));
  // The other phone has the index and none of the bytes.
  const first = connect(holder, other);
  const [otherFailed, otherCopy] = await other.open(album.key, { timeoutMs: 5_000 });
  if (otherFailed) throw otherFailed;
  await expect.poll(() => otherCopy.version()).toBe(3);
  await otherCopy.fetchIndex({ timeoutMs: 5_000 });
  first.cut();

  const second = connect(other, reader);
  const [failed, copy] = await reader.open(album.key, { timeoutMs: 5_000 });
  if (failed) throw failed;
  await expect.poll(() => copy.version()).toBe(3);
  // The index comes only after the read has begun to wait in the newest version.
  second.pause();
  const read = copy.readSmall("/removed.json", 1_000);
  await pause(6_000);
  second.resume();
  await copy.fetchIndex({ timeoutMs: 5_000 });
  second.cut();
  expect(await read).toBeUndefined();

  connect(holder, reader);
  await pause(2_000);
  expect(await copy.has("/removed.json")).toBe(false);
}, 60_000);
