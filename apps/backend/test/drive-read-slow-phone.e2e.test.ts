/** A list that comes slowly, because a video comes over the same connection, is waited for. Real Corestore and Hypercore. */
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

function connect(from: any, to: any, rate: number): void {
  const near = from.replicate(true);
  const far = to.replicate(false);
  const line = slowed(rate);
  near.pipe(line).pipe(far).pipe(near);
  for (const end of [near, far, line]) {
    end.on("error", () => {});
    undo.push(() => end.destroy());
  }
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
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const [albumFailed, albumHere] = await receiver.open(album.key, { timeoutMs: 30_000 });
  if (albumFailed) throw albumFailed;
  await expect.poll(() => albumHere.version(), { timeout: 30_000 }).toBeGreaterThan(1);

  expect(await albumHere.readSmall("/removed.json", 1_000)).toBe("the list");
}, 90_000);
