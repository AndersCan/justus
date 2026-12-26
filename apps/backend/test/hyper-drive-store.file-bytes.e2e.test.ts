import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import type { DownloadResult, Drive, FileBytes } from "../src/ports/drive-store.ts";
import { trackTmpPath } from "./tmp-dirs.ts";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const FILE = randomBytes(320 * 1024);
const WAIT_MS = 10_000;

type Replicable = { replicate(initiator: boolean): unknown };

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

afterAll(async () => {
  for (const stream of streams) stream.destroy();
  const closeInOrder = closers.reverse();
  await closeInOrder.reduce(
    (previous, close) => previous.then(() => close().catch(() => {})),
    Promise.resolve(),
  );
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

/** Peer A holds the file; B, C and D open A's drive over a connection. */
async function startWithFile(): Promise<{ storeA: HyperDriveStore; keyA: string }> {
  const storeA = createHyperDriveStore(makeDir("fb-a-"));
  closers.push(() => storeA.close());
  const ownA = await storeA.openOwn("album/x");
  await ownA.put("/video.mp4", FILE);
  return { storeA, keyA: ownA.key };
}

interface OpenFromOptions {
  storeA: HyperDriveStore;
  keyA: string;
}

async function openFrom(store: HyperDriveStore, options: OpenFromOptions) {
  connect(options.storeA, store);
  const [err, drive] = await store.open(options.keyA, { timeoutMs: WAIT_MS });
  if (err) throw err;
  return drive;
}

/** Asks again while the file's entry is still on its way: until then the drive has no such file. */
async function downloadVideo(drive: Drive): Promise<DownloadResult> {
  const deadline = Date.now() + WAIT_MS;
  let result = await drive.download("/video.mp4", { timeoutMs: WAIT_MS });
  while (result === "missing" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    result = await drive.download("/video.mp4", { timeoutMs: WAIT_MS });
  }
  return result;
}

function collector(): { seen: FileBytes[]; listener: (arrival: FileBytes) => void } {
  const seen: FileBytes[] = [];
  return { seen, listener: (arrival) => seen.push(arrival) };
}

function total(seen: FileBytes[]): number {
  return seen.reduce((sum, arrival) => sum + arrival.bytes, 0);
}

describe("file bytes from other phones", () => {
  it("reports every block of a downloaded file with the drive key and the phone it came from", async () => {
    const { storeA, keyA } = await startWithFile();
    const storeB = createHyperDriveStore(makeDir("fb-b-"));
    closers.push(() => storeB.close());
    const spyA = collector();
    storeA.onFileBytes(spyA.listener);
    const { seen, listener } = collector();
    storeB.onFileBytes(listener);

    const driveB = await openFrom(storeB, { storeA, keyA });
    // A second open of the same drive before the download must not report the bytes twice.
    await openFrom(storeB, { storeA, keyA });
    expect(await downloadVideo(driveB)).toBe("here");

    expect(total(seen)).toBe(FILE.length);
    expect(seen.every((arrival) => arrival.driveKey === keyA)).toBe(true);
    expect(seen.every((arrival) => /^[0-9a-f]{64}$/.test(arrival.peerKey))).toBe(true);
    expect(spyA.seen).toHaveLength(0);
  });

  it("a store with no listener downloads as before", async () => {
    const { storeA, keyA } = await startWithFile();
    const storeC = createHyperDriveStore(makeDir("fb-c-"));
    closers.push(() => storeC.close());
    const driveC = await openFrom(storeC, { storeA, keyA });
    expect(await downloadVideo(driveC)).toBe("here");
    expect(FILE.equals((await driveC.readBytes("/video.mp4")) ?? Buffer.alloc(0))).toBe(true);
  });

  it("a throwing listener does not break the download", async () => {
    const { storeA, keyA } = await startWithFile();
    const storeD = createHyperDriveStore(makeDir("fb-d-"));
    closers.push(() => storeD.close());
    storeD.onFileBytes(() => {
      throw new Error("listener failed");
    });
    const driveD = await openFrom(storeD, { storeA, keyA });
    expect(await downloadVideo(driveD)).toBe("here");
  });
});
