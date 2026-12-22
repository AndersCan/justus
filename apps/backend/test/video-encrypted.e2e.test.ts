import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RENDITION_EXT, type VideoFile } from "@justus/core";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import type { P2pLog } from "../src/p2p-log.ts";
import { addVideo, type AddedVideo, type VideoClaim } from "../src/video/add-video.ts";
import { createCancelSwitch } from "../src/video/cancel-switch.ts";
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
const H264_TEXT = Buffer.from("h264");

const tmpDirs: string[] = [];
const closers: Array<() => Promise<void>> = [];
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
async function listPaths(drive: Drive | Hyperdrive, dir: string): Promise<string[]> {
  const paths: string[] = [];
  try {
    for await (const entry of drive.list(dir, { timeout: WAIT_MS })) paths.push(entry.key);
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

describe("video on an album drive, read with and without the album key", () => {
  let addedVideo: AddedVideo;
  let albumPhone: Drive;
  let driveOnlyPhone: Hyperdrive;
  let blobsCore: Awaited<ReturnType<Corestore["get"]>>;
  let adderDriveKey: string;

  beforeAll(async () => {
    const adder: HyperDriveStore = createHyperDriveStore(makeDir("video-enc-adder-"));
    const albumPhoneStore: HyperDriveStore = createHyperDriveStore(makeDir("video-enc-album-"));
    const driveOnlyCorestore = new Corestore(makeDir("video-enc-driveonly-"));
    closers.push(
      () => adder.close(),
      () => albumPhoneStore.close(),
      () => driveOnlyCorestore.close(),
    );

    const albumKey = randomBytes(32);
    const adderDrive = await adder.openOwn("album/video-encrypted", { albumKey });
    adderDriveKey = adderDrive.key;

    const file: VideoFile = {
      size: MP4.byteLength,
      read: async (offset, length) => MP4.subarray(offset, offset + length),
    };
    const claim: VideoClaim = {
      quality: "default",
      source: { name: VIDEO_NAME, sha256: sha256Hex(MP4), size: MP4.byteLength },
    };
    const result = await addVideo(claim, {
      videoSwitch: "on",
      target: { drive: adderDrive, findRefusal: () => undefined },
      file,
      poster: POSTER,
      cancelSwitch: createCancelSwitch(),
      unfinished: { begin: () => {}, end: () => {} },
      freeBytes: () => undefined,
      inTurn: (run) => run(),
      newId: () => "e2e-video-1",
      nextAddedAt: () => 1,
      now: () => Date.now(),
      log: noLog,
    });
    if (result.kind !== "added") throw new Error(`addVideo refused: ${result.code}`);
    addedVideo = result;

    // Phone with the album key: the control.
    connect(adder, albumPhoneStore);
    const [albumErr, opened] = await albumPhoneStore.open(adderDrive.key, {
      timeoutMs: WAIT_MS,
      albumKey,
    });
    if (albumErr) throw albumErr;
    albumPhone = opened;

    // Phone with only the drive key: a plain Hyperdrive on a raw Corestore, no encryption key.
    driveOnlyPhone = new Hyperdrive(driveOnlyCorestore, Buffer.from(adderDrive.key, "hex"));
    closers.push(() => driveOnlyPhone.close());
    connect(adder, driveOnlyCorestore);
    await driveOnlyPhone.ready();
    await waitUntil(async () => {
      await driveOnlyPhone.core.update({ wait: true });
      return driveOnlyPhone.core.length > 0;
    }, "the drive-key phone to receive the file index");
    await driveOnlyPhone.core.download({ start: 0, end: driveOnlyPhone.core.length }).done();

    const blobsKey = Hyperdrive.getContentKey(driveOnlyPhone.core);
    if (!blobsKey) throw new Error("drive-key phone has no content key");
    blobsCore = driveOnlyCorestore.get({ key: blobsKey });
    closers.push(() => blobsCore.close());
    await blobsCore.ready();
    await waitUntil(async () => {
      await blobsCore.update({ wait: true });
      return blobsCore.length > 0;
    }, "the drive-key phone to receive the file storage");
    await blobsCore.download({ start: 0, end: blobsCore.length }).done();
  });

  it("control: the album-key phone lists both files and reads them byte for byte", async () => {
    const videoPath = `/photos/${addedVideo.id}${addedVideo.ext}`;
    const posterPath = `/thumbs/${addedVideo.id}${RENDITION_EXT}`;

    await waitUntil(async () => {
      const paths = await listPaths(albumPhone, "/photos");
      return paths.includes(videoPath);
    }, "the album-key phone to list the video");

    expect(await listPaths(albumPhone, "/photos")).toContain(videoPath);
    const videoBytes = await albumPhone.readBytes(videoPath);
    const posterBytes = await albumPhone.readBytes(posterPath);
    expect(videoBytes && Buffer.from(videoBytes).equals(MP4)).toBe(true);
    expect(posterBytes && Buffer.from(posterBytes).equals(POSTER)).toBe(true);
  });

  it("drive key only: the phone receives every block yet lists, reads and finds nothing", async () => {
    const videoPath = `/photos/${addedVideo.id}${addedVideo.ext}`;
    const posterPath = `/thumbs/${addedVideo.id}${RENDITION_EXT}`;

    // Every block of both cores has arrived, and there is something to check.
    expect(driveOnlyPhone.core.length).toBeGreaterThan(0);
    expect(blobsCore.length).toBeGreaterThan(0);
    expect(driveOnlyPhone.core.contiguousLength).toBe(driveOnlyPhone.core.length);
    expect(blobsCore.contiguousLength).toBe(blobsCore.length);

    expect(await listPaths(driveOnlyPhone, "/photos")).not.toContain(videoPath);
    expect(await listPaths(driveOnlyPhone, "/thumbs")).not.toContain(posterPath);

    for (const path of [videoPath, posterPath]) {
      const readable = await driveOnlyPhone.get(path).catch(() => null);
      const plainBytes = path === videoPath ? MP4 : POSTER;
      expect(readable === null || !Buffer.from(readable).equals(plainBytes)).toBe(true);
    }

    const storageBytes = await storedBytes(blobsCore);
    const indexBytes = await storedBytes(driveOnlyPhone.core);
    for (const [label, bytes] of [
      ["file storage", storageBytes],
      ["file index", indexBytes],
    ] as const) {
      expect(bytes.indexOf(MP4_MIDDLE_RUN), `${label} holds an mp4 run`).toBe(-1);
      expect(bytes.indexOf(POSTER_MARKER), `${label} holds the poster marker`).toBe(-1);
      expect(bytes.indexOf(Buffer.from(VIDEO_NAME)), `${label} holds the name`).toBe(-1);
      expect(bytes.indexOf(H264_TEXT), `${label} holds "h264"`).toBe(-1);
    }
  });

  it("the same search finds all of them in plain bytes, so the search works", () => {
    expect(MP4.indexOf(MP4_MIDDLE_RUN)).toBeGreaterThanOrEqual(0);
    expect(POSTER.indexOf(POSTER_MARKER)).toBeGreaterThanOrEqual(0);
    expect(Buffer.from(VIDEO_NAME).indexOf(Buffer.from(VIDEO_NAME))).toBe(0);
    expect(MP4.indexOf(H264_TEXT)).toBeGreaterThanOrEqual(0);
    expect(adderDriveKey).toMatch(/^[0-9a-f]{64}$/);
  });
});
