/** A video that is being copied to another album stops for whatever else the person does there, on real drives. */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { PhotoError } from "../src/photo-error.ts";
import { copyOwnPhoto } from "../src/photos/copy-own-photo.ts";
import type { Drive, RangeStream } from "../src/ports/drive-store.ts";
import { createCancelSwitch } from "../src/video/cancel-switch.ts";
import { sharedAlbum, type Peer } from "./p2p-scenarios.ts";
import { eventually, realNet, type Net } from "./real-peers.ts";

const MP4 = readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/chrome.mp4", import.meta.url)),
);
/** A slowed copy of the video takes this long. */
const COPY_MS = 10_000;
const STEPS = 100;
/** Far below `COPY_MS`, with room for a busy machine. */
const SOON_MS = 5_000;

const nets: Net[] = [];
afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reads of whole videos hand out small parts with a pause between them, as a slow phone does. */
function slowReads(peer: Peer) {
  const slow = { isOn: false, begun: 0 };
  async function* inSteps(stream: RangeStream, size: number) {
    slow.begun += 1;
    const step = Math.ceil(size / STEPS);
    for await (const chunk of stream) {
      for (let at = 0; at < chunk.byteLength; at += step) {
        await sleep(COPY_MS / STEPS);
        yield chunk.subarray(at, at + step);
      }
    }
  }
  const openOwn = peer.drives.openOwn.bind(peer.drives);
  peer.drives.openOwn = async (...args) => {
    const drive: Drive = await openOwn(...args);
    const readRange = drive.readRange.bind(drive);
    drive.readRange = async (path, options) => {
      const read = await readRange(path, options);
      if (!slow.isOn || read.kind !== "open" || !path.endsWith(".mp4")) return read;
      const { stream, size } = read;
      const slowed: RangeStream = {
        on: stream.on.bind(stream),
        destroy: () => stream.destroy(),
        [Symbol.asyncIterator]: () => inSteps(stream, size),
      };
      return { ...read, stream: slowed };
    };
    return drive;
  };
  return slow;
}

type Slow = ReturnType<typeof slowReads>;

async function phones() {
  const net = await realNet();
  nets.push(net);
  const slows = new Map<string, Slow>();
  const slowNet: Net = {
    ...net,
    async peer(name, storageDir) {
      const peer = await net.peer(name, storageDir, { videoSwitch: "on" });
      slows.set(name, slowReads(peer));
      return peer;
    },
  };
  const { admin, joiner, folderId, joinerFolderId } = await sharedAlbum(slowNet, "Ada", "Ben");
  const { members } = await admin.store.status();
  const benKey = members.find((member: { name: string }) => member.name === "Ben")?.key ?? "";
  return { admin, joiner, slows, folderId, joinerFolderId, benKey };
}

/** An album of the phone's own with one video, whose copy to `toFolderId` has begun. */
async function startCopy(peer: Peer, options: { toFolderId: string; slow?: Slow }) {
  const { toFolderId, slow } = options;
  if (!slow) throw new Error("the phone has no slow reads");
  const [error, made] = await peer.store.createFolder("Trip");
  if (error) throw error;
  const fromFolderId: string = made.folder.id;
  const folder = join(peer.storageDir, "cache", "video");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "video.mp4");
  const poster = join(folder, "poster.jpg");
  writeFileSync(path, MP4);
  writeFileSync(poster, Buffer.from("ffd8ffe0", "hex"));
  const source = { name: "Trip.mov", sha256: "ab".repeat(32), size: 9_000_000 };
  const [refused, video] = await peer.store.addVideo({
    path,
    poster,
    quality: "default",
    source,
    folderId: fromFolderId,
  });
  if (refused) throw refused;
  slow.isOn = true;
  const copy = peer.store.copyTo(video.id, { fromFolderId, toFolderId });
  await eventually(
    () => slow.begun,
    (begun: number) => begun > 0,
    "the copy to begin",
  );
  await sleep(500);
  return { id: video.id, fromFolderId, copy, slow };
}

/** Runs `act` and checks that it is soon done. */
async function soon<T>(what: string, act: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  const result = await act();
  const ms = Date.now() - startedAt;
  if (process.env.COPY_STOP_TIMES) appendFileSync(process.env.COPY_STOP_TIMES, `${what}: ${ms} ms\n`);
  expect(ms, what).toBeLessThan(SOON_MS);
  return result;
}

async function namesIn(peer: Peer, folderId: string): Promise<string[]> {
  const photos = await peer.store.list({ all: true });
  const inAlbum = photos.filter((photo) => photo.folderId === folderId);
  return inAlbum.map((photo) => photo.name).toSorted();
}

/** Adds the app would still have to clean up at its next start. */
function unfinishedOn(peer: Peer): string[] {
  const dir = join(peer.storageDir, "video-adds");
  return existsSync(dir) ? readdirSync(dir) : [];
}

it("Stop ends the copy with nothing left, and the video can be copied again", async () => {
  const { admin, slows, folderId } = await phones();
  const running = await startCopy(admin, { toFolderId: folderId, slow: slows.get("Ada") });
  const { id, fromFolderId, copy, slow } = running;
  const [error] = await soon("Stop", async () => {
    expect(await admin.store.cancelAddVideo(id)).toBe(true);
    return copy;
  });
  expect(error?.code).toBe(PhotoError.REQUEST_CANCELLED);
  expect(await namesIn(admin, folderId)).toEqual(["a.jpg"]);
  expect(unfinishedOn(admin)).toEqual([]);

  slow.isOn = false;
  const again = await admin.store.copyTo(id, { fromFolderId, toFolderId: folderId });
  expect(again).toEqual([null, { copied: true }]);
  // Too late: what landed stays.
  expect(await admin.store.cancelAddVideo(id)).toBe(false);
  expect(await namesIn(admin, folderId)).toEqual(["Trip.mov", "a.jpg"]);
}, 60_000);

it("a photo added and a person removed during the copy go first, and the copy still lands", async () => {
  const { admin, slows, folderId, benKey } = await phones();
  const slow = slows.get("Ada");
  const { copy } = await startCopy(admin, { toFolderId: folderId, slow });
  const bytes = new Uint8Array([213, 2, 3]);
  const [addError] = await soon("add a photo", () =>
    admin.store.addBytes("new.jpg", bytes, folderId),
  );
  expect(addError).toBeNull();
  await eventually(
    () => slow?.begun ?? 0,
    (begun: number) => begun > 1,
    "the copy to begin again",
  );
  const [removeError] = await soon("Remove", () => admin.store.removeMember(folderId, benKey));
  expect(removeError).toBeNull();
  expect(await copy).toEqual([null, { copied: true }]);
  expect(await namesIn(admin, folderId)).toEqual(["Trip.mov", "a.jpg", "new.jpg"]);
  expect(unfinishedOn(admin)).toEqual([]);
}, 90_000);

it("Delete of the album the copy goes to does not wait for the copy", async () => {
  const { admin, slows, folderId } = await phones();
  const { copy } = await startCopy(admin, { toFolderId: folderId, slow: slows.get("Ada") });
  const [error] = await soon("Delete", () => admin.store.deleteAlbum(folderId));
  expect(error).toBeNull();
  const [stopped] = await soon("copy after Delete", () => copy);
  expect(stopped).not.toBeNull();
}, 60_000);

it("Delete of the album the video is in does not wait for the copy, and leaves nothing in the other", async () => {
  const { admin, slows, folderId } = await phones();
  const running = await startCopy(admin, { toFolderId: folderId, slow: slows.get("Ada") });
  const { copy, fromFolderId } = running;
  const [error] = await soon("Delete the source", () => admin.store.deleteAlbum(fromFolderId));
  expect(error).toBeNull();
  const [stopped] = await soon("copy after Delete the source", () => copy);
  expect(stopped?.code).toBe(PhotoError.NOT_FOUND);
  expect(await namesIn(admin, folderId)).toEqual(["a.jpg"]);
  expect(unfinishedOn(admin)).toEqual([]);
}, 60_000);

it("Leave does not wait for the copy", async () => {
  const { joiner, slows, joinerFolderId } = await phones();
  const { copy } = await startCopy(joiner, { toFolderId: joinerFolderId, slow: slows.get("Ben") });
  const [error] = await soon("Leave", () => joiner.store.leaveAlbum(joinerFolderId));
  expect(error).toBeNull();
  const [stopped] = await soon("copy after Leave", () => copy);
  expect(stopped).not.toBeNull();
}, 60_000);

it("a person who is removed while copying to the album stops copying", async () => {
  const { admin, joiner, slows, folderId, joinerFolderId, benKey } = await phones();
  const { copy } = await startCopy(joiner, { toFolderId: joinerFolderId, slow: slows.get("Ben") });
  const [error] = await admin.store.removeMember(folderId, benKey);
  expect(error).toBeNull();
  const [stopped] = await soon("copy after being removed", () => copy);
  expect(stopped?.code).toBe(PhotoError.NOT_A_MEMBER);
  expect(unfinishedOn(joiner)).toEqual([]);
}, 60_000);

it("a copy that fails after its poster was written leaves none of the poster's bytes on the disk", async () => {
  const dir = mkdtempSync(join(tmpdir(), "justus-copy-"));
  const drives = createHyperDriveStore(dir);
  try {
    const from = await drives.openOwn("from");
    const to = await drives.openOwn("to");
    await from.put("/thumbs/p1.jpg", new Uint8Array(3_000).fill(7));
    await from.put("/photos/p1.mp4", MP4, { metadata: { thumb: true, sha256: "aa" } });
    const full: Drive = {
      ...to,
      writeStream(path, options) {
        if (path.startsWith("/photos/")) throw new Error("write failed");
        return to.writeStream(path, options);
      },
    };
    const copy = await copyOwnPhoto({
      from,
      to: full,
      id: "p1",
      newId: () => "p2",
      nextAddedAt: () => 50,
      hasRoom: () => true,
      unfinished: { begin: () => {}, end: () => {} },
      cancelSwitch: createCancelSwitch(),
      findStop: () => undefined,
      log: () => {},
    });
    expect(copy).toEqual({ kind: "failed", reason: "photo: write failed" });
    // It deletes what is still here of any version of the photo, and says how much that was.
    const left = await to.clearEveryVersion?.(["p2"], { timeoutMs: 5_000 });
    expect(left).toEqual([null, { cleared: 0 }]);
  } finally {
    await drives.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
