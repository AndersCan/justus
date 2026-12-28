import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world.ts";
import { type Drive, type DriveWriter, StoreLockedError } from "../ports/drive-store.ts";
import { addVideo, type AddVideoDeps, type VideoClaim } from "./add-video.ts";
import { createCancelSwitch } from "./cancel-switch.ts";
import { refuse } from "./video-refusal.ts";

const CLEAN = readFileSync(
  fileURLToPath(new URL("../../../../packages/core/fixtures/video/clean.mp4", import.meta.url)),
);
const POSTER = Buffer.from("ffd8ffe0", "hex");
const CLAIM: VideoClaim = {
  quality: "default",
  source: { name: "Beach.mov", sha256: "ab".repeat(32), size: 9_000_000 },
};

/** An own drive, everything `addVideo` needs, and what is in the drive afterwards. */
async function setUp(overrides: Partial<AddVideoDeps> = {}) {
  const hub = createFakeHub();
  const drive = await createFakeDriveStore({ hub, node: addFakeNode(hub) }).openOwn();
  const cancelSwitch = createCancelSwitch();
  const underWay = new Set<string>();
  const deps: AddVideoDeps = {
    videoSwitch: "on",
    target: { drive, findRefusal: () => undefined },
    file: { size: CLEAN.length, read: async (from, length) => CLEAN.subarray(from, from + length) },
    poster: POSTER,
    cancelSwitch,
    unfinished: {
      begin: (add) => underWay.add(add.id),
      end: (add) => underWay.delete(add.id),
    },
    freeBytes: () => undefined,
    inTurn: (run) => run(),
    newId: () => "clip",
    nextAddedAt: () => 1,
    now: () => 0,
    log: () => {},
    ...overrides,
  };
  return { deps, drive, cancelSwitch, underWay };
}

/** The same drive with some calls replaced. */
function altered(drive: Drive, calls: Partial<Drive>): Drive {
  return Object.assign(Object.create(drive), calls);
}

interface WriterOptions {
  /** Ending of the one file whose writes change. */
  of?: string;
}

/** The drive, with the calls that write the video, or the file named in `options`, replaced. */
function withWriter(
  drive: Drive,
  change: (writer: DriveWriter) => Partial<DriveWriter>,
  options: WriterOptions = {},
): Drive {
  const { of = ".mp4" } = options;
  return altered(drive, {
    writeStream: (path, file) => {
      const writer = drive.writeStream(path, file);
      return path.endsWith(of) ? { ...writer, ...change(writer) } : writer;
    },
  });
}

/** A promise and the call that resolves it. */
function createGate() {
  let resolve = () => {};
  const promise = new Promise<void>((open) => {
    resolve = open;
  });
  return { promise, resolve };
}

async function pathsIn(drive: Drive): Promise<string[]> {
  const paths: string[] = [];
  for (const folder of ["/photos", "/thumbs"]) {
    for await (const entry of drive.list(folder)) {
      paths.push(entry.path);
    }
  }
  return paths;
}

describe("addVideo", () => {
  it("answers at once when it is cancelled while waiting its turn, and writes nothing then", async () => {
    const gate = createGate();
    const waiting = createGate();
    const { deps, drive, cancelSwitch } = await setUp({
      inTurn: async (run) => {
        waiting.resolve();
        await gate.promise;
        return run();
      },
    });
    const adding = addVideo(CLAIM, deps);
    await waiting.promise;
    expect(cancelSwitch.cancel()).toBe(true);
    expect(await adding).toEqual(refuse("cancelled"));
    gate.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    expect(await pathsIn(drive)).toEqual([]);
  });

  it("removes a video whose last byte landed just as it was cancelled", async () => {
    const { deps, drive, cancelSwitch, underWay } = await setUp();
    let landed: string[] = [];
    deps.target.drive = withWriter(drive, (writer) => ({
      end: async () => {
        await writer.end();
        landed = await pathsIn(drive);
        cancelSwitch.cancel();
      },
    }));
    expect(await addVideo(CLAIM, deps)).toEqual(refuse("cancelled"));
    expect(landed).toEqual(["/photos/clip.mp4", "/thumbs/clip.jpg"]);
    expect(await pathsIn(drive)).toEqual([]);
    expect([...underWay]).toEqual([]);
  });

  it("does not take a cancel once the video is in the album", async () => {
    const { deps, drive, cancelSwitch } = await setUp();
    expect(await addVideo(CLAIM, deps)).toMatchObject({ kind: "added" });
    expect(cancelSwitch.cancel()).toBe(false);
    expect(await pathsIn(drive)).toHaveLength(2);
  });

  it("stops between two pieces when the album is no longer this phone's to write", async () => {
    const { deps, drive } = await setUp();
    let hasMoved = false;
    deps.target = {
      drive: withWriter(drive, (writer) => ({
        write: (piece) => {
          hasMoved = true;
          return writer.write(piece);
        },
      })),
      findRefusal: () => (hasMoved ? refuse("album-moved") : undefined),
    };
    expect(await addVideo(CLAIM, deps)).toEqual(refuse("album-moved"));
    expect(await pathsIn(drive)).toEqual([]);
  });

  it("refuses a poster that carries more than the picture, and writes nothing", async () => {
    const { deps, drive } = await setUp();
    const xmp = Buffer.from("http://ns.adobe.com/xap/1.0/\0<x/>");
    deps.poster = Buffer.concat([
      Buffer.from("ffd8ffe1", "hex"),
      Buffer.from([0, xmp.length + 2]),
      xmp,
    ]);
    expect(await addVideo(CLAIM, deps)).toEqual(refuse("bad-poster", { detail: "metadata" }));
    expect(await pathsIn(drive)).toEqual([]);
  });

  it("removes the poster when the disk fills up, and says so", async () => {
    const { deps, drive, underWay } = await setUp();
    const full = Object.assign(new Error("ENOSPC: /private/name.mp4"), { code: "ENOSPC" });
    deps.target.drive = withWriter(drive, () => ({ write: () => Promise.reject(full) }));
    expect(await addVideo(CLAIM, deps)).toEqual(refuse("no-space"));
    expect(await pathsIn(drive)).toEqual([]);
    expect([...underWay]).toEqual([]);
  });

  it("says that the disk is full when only the text of the error does", async () => {
    const { deps, drive } = await setUp();
    const full = new Error("IO error: No space left on device: /private/000012.log");
    deps.target.drive = withWriter(drive, () => ({ write: () => Promise.reject(full) }));
    expect(await addVideo(CLAIM, deps)).toEqual(refuse("no-space"));
  });

  it("says so when the store takes no writes until Justus was opened again", async () => {
    const { deps, drive } = await setUp();
    const locked = new StoreLockedError({ cause: new Error("IO error: No space left on device") });
    deps.target.drive = withWriter(drive, () => ({ write: () => Promise.reject(locked) }));
    expect(await addVideo(CLAIM, deps)).toEqual(refuse("store-locked"));
  });

  it("stops at the first piece after the album is no longer this phone's to write", async () => {
    const { deps, drive } = await setUp();
    let reads = 0;
    let hasMoved = false;
    const { file } = deps;
    deps.file = {
      size: file.size,
      read: (offset, length) => {
        reads += hasMoved ? 1 : 0;
        return file.read(offset, length);
      },
    };
    deps.target = {
      drive: withWriter(
        drive,
        (writer) => ({
          end: async () => {
            await writer.end();
            hasMoved = true;
          },
        }),
        { of: ".jpg" },
      ),
      findRefusal: () => (hasMoved ? refuse("album-moved") : undefined),
    };
    expect(await addVideo(CLAIM, deps)).toEqual(refuse("album-moved"));
    expect(reads).toBe(0);
    expect(await pathsIn(drive)).toEqual([]);
  });

  it("keeps its note for the next start when what it wrote cannot be erased", async () => {
    const { deps, drive, underWay } = await setUp();
    const broken = () => Promise.reject(new Error("the drive is closed"));
    deps.target.drive = altered(
      withWriter(drive, () => ({ write: broken })),
      { del: broken },
    );
    expect(await addVideo(CLAIM, deps)).toMatchObject({ code: "failed" });
    expect([...underWay]).toEqual(["clip"]);
  });
});
