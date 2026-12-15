import * as sodium from "sodium-native";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { trackTmpPath } from "./tmp-dirs.ts";
import Corestore from "corestore";
import Hyperdrive from "hyperdrive";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const JPEG_HEADER = Buffer.from("ffd8ffe000104a464946", "hex");
const PHOTO = Buffer.concat([JPEG_HEADER, Buffer.alloc(4000, 7)]);
const WAIT_MS = 10_000;

type Replicable = { replicate(initiator: boolean): unknown };
type WaitUntilOptions = { what: string };

const tmpDirs: string[] = [];
const streams: ReplicationStream[] = [];
const closers: Array<() => Promise<void>> = [];

function makeDir(prefix: string): string {
  const dir = trackTmpPath(mkdtempSync(join(tmpdir(), prefix)));
  tmpDirs.push(dir);
  return dir;
}

// Corestore's replicate stream is a streamx stream, not a node:stream Duplex, so check structure.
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

/** Joins two replicating endpoints over a duplex pair, as the e2e harness does. */
function connect(initiator: Replicable, responder: Replicable): void {
  const near = initiator.replicate(true);
  const far = responder.replicate(false);
  if (!isReplicationStream(near) || !isReplicationStream(far)) {
    throw new Error("replicate did not return a stream");
  }
  streams.push(near, far);
  near.pipe(far).pipe(near);
}

async function waitUntil(check: () => Promise<boolean>, options: WaitUntilOptions): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`timed out waiting for ${options.what}`);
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

describe("album key on the drive store", () => {
  it("a peer without the album key holds only ciphertext", async () => {
    const storeA: HyperDriveStore = createHyperDriveStore(makeDir("album-a-"));
    const storeB: HyperDriveStore = createHyperDriveStore(makeDir("album-b-"));
    const corestoreC = new Corestore(makeDir("album-c-"));
    closers.push(
      () => storeA.close(),
      () => storeB.close(),
      () => corestoreC.close(),
    );

    const albumKey = randomBytes(32);
    const ownA = await storeA.openOwn("album/x", { albumKey });
    await ownA.put("/photo.jpg", PHOTO);

    connect(storeA, storeB);
    const [errB, driveB] = await storeB.open(ownA.key, { timeoutMs: WAIT_MS, albumKey });
    if (errB) throw errB;
    let readByB: Buffer | undefined;
    await waitUntil(
      async () => {
        const bytes = await driveB?.readBytes("/photo.jpg");
        if (bytes) readByB = Buffer.from(bytes);
        return readByB !== undefined;
      },
      { what: "peer B to read the photo" },
    );
    expect(readByB?.equals(PHOTO)).toBe(true);

    // Peer C: a plain Hyperdrive on a raw Corestore, no encryption key.
    const driveC = new Hyperdrive(corestoreC, Buffer.from(ownA.key, "hex"));
    closers.push(() => driveC.close());
    connect(storeA, corestoreC);
    await driveC.ready();
    /** getBlobs() would decode the encrypted header and throw, so derive the blobs core key from the db core's manifest instead. */
    await waitUntil(
      async () => {
        await driveC.core.update({ wait: true });
        return driveC.core.length > 0;
      },
      { what: "peer C to replicate the drive manifest" },
    );
    const blobsKey = Hyperdrive.getContentKey(driveC.core);
    expect(blobsKey).not.toBeNull();
    const blobsCore = corestoreC.get({ key: blobsKey });
    closers.push(() => blobsCore.close());
    await blobsCore.ready();
    await waitUntil(
      async () => {
        await blobsCore.update({ wait: true });
        return blobsCore.length > 0;
      },
      { what: "peer C to replicate the photo blobs" },
    );
    await blobsCore.download({ start: 0, end: blobsCore.length }).done();

    expect(blobsCore.length).toBeGreaterThan(0);
    const blobBlocks = await Promise.all(
      Array.from({ length: blobsCore.length }, (_, i) => blobsCore.get(i)),
    );
    for (const block of blobBlocks) {
      expect(Buffer.from(block).indexOf(JPEG_HEADER)).toBe(-1);
    }
    const dbBlocks = await Promise.all(
      Array.from({ length: driveC.core.length }, (_, i) => driveC.core.get(i)),
    );
    for (const block of dbBlocks) {
      expect(Buffer.from(block).indexOf(Buffer.from("photo.jpg"))).toBe(-1);
    }

    // Sanity: the plaintext does carry the header, so the check above can fail.
    expect(PHOTO.indexOf(JPEG_HEADER)).toBe(0);
  });

  it("reopening a drive with a different album key is an error", async () => {
    const storeA: HyperDriveStore = createHyperDriveStore(makeDir("album-reopen-"));
    closers.push(() => storeA.close());

    const ownA = await storeA.openOwn("album/y", { albumKey: randomBytes(32) });

    const [wrongKeyErr] = await storeA.open(ownA.key, {
      timeoutMs: 1000,
      albumKey: randomBytes(32),
    });
    expect(wrongKeyErr).toBeInstanceOf(Error);

    const [noKeyErr] = await storeA.open(ownA.key, { timeoutMs: 1000 });
    expect(noKeyErr).toBeInstanceOf(Error);
  });

  it("an album key that is not 32 bytes is an error", async () => {
    const storeA: HyperDriveStore = createHyperDriveStore(makeDir("album-length-"));
    closers.push(() => storeA.close());

    await expect(storeA.openOwn("album/short", { albumKey: new Uint8Array(16) })).rejects.toThrow(
      "album key must be 32 bytes",
    );
    await expect(storeA.openOwn("album/empty", { albumKey: new Uint8Array(0) })).rejects.toThrow(
      "album key must be 32 bytes",
    );

    const own = await storeA.openOwn("album/z", { albumKey: randomBytes(32) });
    const [shortKeyErr] = await storeA.open(own.key, {
      timeoutMs: 1000,
      albumKey: new Uint8Array(16),
    });
    expect(shortKeyErr).toBeInstanceOf(Error);
  });
});

describe("new album key", () => {
  it("newAlbumKey gives a 64-hex key and an id derived from it, and a fresh key each call", async () => {
    const store: HyperDriveStore = createHyperDriveStore(makeDir("album-new-key-"));
    closers.push(() => store.close());
    await store.ready();

    const [errA, first] = store.newAlbumKey();
    if (errA) throw errA;
    const [errB, second] = store.newAlbumKey();
    if (errB) throw errB;

    expect(first.key).toMatch(/^[0-9a-f]{64}$/);
    expect(first.id).toMatch(/^[0-9a-f]{16}$/);
    expect(second.key).not.toBe(first.key);

    const keyBytes = Buffer.from(first.key, "hex");
    const digest = Buffer.alloc(32);
    sodium.crypto_generichash(
      digest,
      Buffer.concat([Buffer.from("justus-albumkey-id/v1"), keyBytes]),
    );
    expect(first.id).toBe(digest.subarray(0, 8).toString("hex"));
  });
});
