import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import type { P2pLog } from "../src/p2p-log.ts";
import { addVideo, type VideoClaim } from "../src/video/add-video.ts";
import { createCancelSwitch } from "../src/video/cancel-switch.ts";
import { videoPathsOf } from "../src/video/video-paths.ts";
import { trackTmpPath } from "./tmp-dirs.ts";

const WAIT_MS = 10_000;
const MP4_PATH = fileURLToPath(
  new URL("../../../packages/core/fixtures/video/clean.mp4", import.meta.url),
);
const MP4 = readFileSync(MP4_PATH);
const VIDEO_NAME = "Beach Holiday Clip.mp4";
const POSTER_MARKER = Buffer.from("POSTER-MARK-5d1c-recognisable");
const POSTER = Buffer.concat([
  Buffer.from("ffd8ff", "hex"),
  POSTER_MARKER,
  Buffer.alloc(320, 0x61),
]);
/** A 32-byte run from the middle of the mp4: long enough that a match is not chance. */
const MP4_MIDDLE_RUN = MP4.subarray(Math.floor(MP4.length / 2), Math.floor(MP4.length / 2) + 32);
/** What a reader of the stored bytes could look for, by name. */
const TRACES: ReadonlyArray<[string, Buffer]> = [
  ["a run of the mp4", MP4_MIDDLE_RUN],
  ["the poster", POSTER_MARKER],
  ["the file name", Buffer.from(VIDEO_NAME)],
  ["the codec in the record", Buffer.from('"codec":"h264"')],
];

const tmpDirs: string[] = [];
const closers: Array<() => Promise<void>> = [];
const VIDEO_ID = "e2e-video-1";
const noLog: P2pLog = () => {};

function makeDir(prefix: string): string {
  const dir = trackTmpPath(mkdtempSync(join(tmpdir(), prefix)));
  tmpDirs.push(dir);
  return dir;
}

interface ReplicationStream {
  pipe(destination: ReplicationStream): ReplicationStream;
  destroy(): void;
}

function isReplicationStream(value: unknown): value is ReplicationStream {
  return (
    typeof value === "object" &&
    value !== null &&
    "pipe" in value &&
    typeof value.pipe === "function"
  );
}

/** Joins two replicating endpoints over a duplex pair, as the existing album-key e2e test does. */
function connect(
  initiator: { replicate(initiator: boolean): unknown },
  responder: { replicate(initiator: boolean): unknown },
): void {
  const near = initiator.replicate(true);
  const far = responder.replicate(false);
  if (!isReplicationStream(near) || !isReplicationStream(far)) {
    throw new Error("replicate did not return a stream");
  }
  streams.push(near, far);
  near.pipe(far).pipe(near);
}
const streams: ReplicationStream[] = [];

async function waitUntil(check: () => Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** Every block a core holds, concatenated, so a search also finds a run that spans two blocks. */
async function storedBytes(core: {
  readonly length: number;
  get(index: number): Promise<Uint8Array | null | undefined>;
}): Promise<Buffer> {
  const blocks: Buffer[] = [];
  for (let index = 0; index < core.length; index++) {
    const block = await core.get(index);
    if (block) blocks.push(Buffer.from(block));
  }
  return Buffer.concat(blocks);
}

/** Lists the entry paths under a directory; a drive that cannot be read as a list reports no paths. */
async function listPaths(drive: Pick<Drive, "list">, dir: string): Promise<string[]> {
  const paths: string[] = [];
  try {
    for await (const entry of drive.list(dir)) paths.push(entry.path);
  } catch {
    return [];
  }
  return paths;
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

afterAll(async () => {
  for (const stream of streams) stream.destroy();
  const closeInOrder = closers.reverse();
  await closeInOrder.reduce(
    (previous, close) => previous.then(() => close().catch(() => {})),
    Promise.resolve(),
  );
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

/** Adds the video to the own drive of a new phone; without an album key the drive is plain. */
async function phoneWithVideo(options: { albumKey?: Buffer }) {
  const store: HyperDriveStore = createHyperDriveStore(makeDir("video-enc-adder-"));
  closers.push(() => store.close());
  const drive = await store.openOwn("album/video-encrypted", options);
  const claim: VideoClaim = {
    quality: "default",
    source: { name: VIDEO_NAME, sha256: sha256Hex(MP4), size: MP4.byteLength },
  };
  const result = await addVideo(claim, {
    videoSwitch: "on",
    target: { drive, findRefusal: () => undefined },
    file: {
      size: MP4.byteLength,
      read: async (offset: number, length: number) => MP4.subarray(offset, offset + length),
    },
    poster: POSTER,
    cancelSwitch: createCancelSwitch(),
    unfinished: { begin: () => {}, end: () => {} },
    freeBytes: () => undefined,
    inTurn: (run) => run(),
    newId: () => VIDEO_ID,
    nextAddedAt: () => 1,
    now: () => Date.now(),
    log: noLog,
  });
  expect(result.kind).toBe("added");
  return { store, driveKey: drive.key };
}

/** A phone that has the drive key alone and downloads every block of the drive. */
async function downloadWithDriveKey(from: Awaited<ReturnType<typeof phoneWithVideo>>) {
  const corestore = new Corestore(makeDir("video-enc-driveonly-"));
  const drive = new Hyperdrive(corestore, Buffer.from(from.driveKey, "hex"));
  closers.push(
    () => corestore.close(),
    () => drive.close(),
  );
  connect(from.store, corestore);
  await drive.ready();
  await waitUntil(async () => {
    await drive.core.update({ wait: true });
    return drive.core.length > 0;
  }, "the file index");
  await drive.core.download({ start: 0, end: drive.core.length }).done();
  // Not `drive.getBlobs()`: it reads the index, which this phone cannot when the drive is encrypted.
  const blobsKey = Hyperdrive.getContentKey(drive.core);
  if (!blobsKey) throw new Error("the drive names no file storage");
  const blobs = corestore.get({ key: blobsKey });
  closers.push(() => blobs.close());
  await blobs.ready();
  await waitUntil(async () => {
    await blobs.update({ wait: true });
    return blobs.length > 0;
  }, "the file storage");
  await blobs.download({ start: 0, end: blobs.length }).done();
  expect(drive.core.contiguousLength).toBe(drive.core.length);
  expect(blobs.contiguousLength).toBe(blobs.length);
  const stored = Buffer.concat([await storedBytes(drive.core), await storedBytes(blobs)]);
  return { drive, stored };
}

describe("a video in an album drive, on a phone that has only the drive key", () => {
  it("is read whole by a phone with the album key, and not at all without it", async () => {
    const albumKey = randomBytes(32);
    const adder = await phoneWithVideo({ albumKey });
    const { video, poster } = videoPathsOf(VIDEO_ID);

    // The control: the same drive, over the same kind of connection, with the album key.
    const member = createHyperDriveStore(makeDir("video-enc-album-"));
    closers.push(() => member.close());
    connect(adder.store, member);
    const [failure, opened] = await member.open(adder.driveKey, { timeoutMs: WAIT_MS, albumKey });
    if (failure) throw failure;
    await waitUntil(async () => (await listPaths(opened, "/photos")).includes(video), "the video");
    for (const path of [video, poster]) {
      expect(await opened.download(path, { timeoutMs: WAIT_MS })).toBe("here");
    }
    expect(MP4.equals((await opened.readBytes(video)) ?? Buffer.alloc(0))).toBe(true);
    expect(POSTER.equals((await opened.readBytes(poster)) ?? Buffer.alloc(0))).toBe(true);

    const { drive, stored } = await downloadWithDriveKey(adder);
    expect(stored.length).toBeGreaterThan(MP4.length);
    for (const path of [video, poster]) {
      const bytes = await drive.get(path, { wait: false }).catch(() => null);
      expect(bytes, path).toBeNull();
    }
    for (const [name, trace] of TRACES) {
      expect(stored.indexOf(trace), name).toBe(-1);
    }
  }, 40_000);

  it("would be found by the same search if the drive were plain", async () => {
    const { drive, stored } = await downloadWithDriveKey(await phoneWithVideo({}));
    expect(MP4.equals((await drive.get(videoPathsOf(VIDEO_ID).video)) ?? Buffer.alloc(0))).toBe(
      true,
    );
    for (const [name, trace] of TRACES) {
      expect(stored.indexOf(trace), name).toBeGreaterThan(-1);
    }
  }, 40_000);
});
