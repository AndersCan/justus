import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { Drive, DriveEntry, RangeRead, RangeStream } from "../ports/drive-store.ts";
import { DRIVE_PATH_PHOTOS } from "./gallery.ts";
import {
  type CopyOutOptions,
  clearSharedOut,
  copyOwnPhotoOut,
  OUT_WAIT_MS,
  sharedOutName,
} from "./copy-out.ts";

const files = {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} as unknown as CopyOutOptions["fs"];
const paths = { join };
const BYTES = Buffer.from("hello photo");
const SHARE_NAME = /^justus-[a-z0-9-]+\.[a-z0-9]+$/;

let root: string;
let shared: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "copy-out-"));
  shared = join(root, "shared-out");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

interface PhotoOptions {
  metadata?: Record<string, unknown>;
  ext?: string;
}

/** A photo entry; its bytes are `BYTES`. */
function photo(id: string, options: PhotoOptions = {}): DriveEntry {
  const { metadata = { thumb: true }, ext = ".jpg" } = options;
  return { path: `${DRIVE_PATH_PHOTOS}/${id}${ext}`, size: BYTES.length, metadata };
}

interface FakeDriveOptions {
  reads?: Record<string, RangeRead>;
}

/** A fake drive: `list` over the photos, `readRange` from `BYTES` unless `reads` names the path. */
function fakeDrive(entries: DriveEntry[], options: FakeDriveOptions = {}): Drive {
  const reads = options.reads ?? {};
  return {
    async *list(dir: string) {
      if (dir === DRIVE_PATH_PHOTOS) yield* entries;
    },
    async readRange(file: string) {
      const named = reads[file];
      if (named) return named;
      const entry = entries.find((e) => e.path === file);
      if (!entry) return { kind: "missing" };
      return {
        kind: "open",
        size: entry.size,
        metadata: entry.metadata,
        start: 0,
        end: entry.size - 1,
        stream: Readable.from([BYTES]) as unknown as RangeStream,
      };
    },
  } as unknown as Drive;
}

/** Writes what the stream gives to `target`, and answers with the byte count. */
async function writeChunks(source: RangeStream, target: string): Promise<number> {
  const chunks: Buffer[] = [];
  for await (const chunk of source) chunks.push(Buffer.from(chunk));
  const everything = Buffer.concat(chunks);
  writeFileSync(target, everything);
  return everything.length;
}

function copyOpts(from: Drive, over: Partial<CopyOutOptions> = {}): CopyOutOptions {
  return {
    from,
    id: "k3f9a2",
    batch: "b1",
    dir: shared,
    hasRoom: () => true,
    writeFile: writeChunks,
    fs: files,
    path: paths,
    ...over,
  };
}

describe("copyOwnPhotoOut", () => {
  it("a batch name outside the share pattern fails as bad batch and touches nothing on disk", async () => {
    const result = await copyOwnPhotoOut(copyOpts(fakeDrive([photo("k3f9a2")]), { batch: "../x" }));

    expect(result).toEqual({ kind: "failed", reason: "bad batch" });
    expect(readdirSync(root)).toEqual([]);
  });

  it("an id with no photo on this drive gives not-found", async () => {
    const result = await copyOwnPhotoOut(copyOpts(fakeDrive([photo("someone-else")])));

    expect(result).toEqual({ kind: "not-found" });
  });

  it("a photo whose metadata lacks thumb true gives no-small-copy", async () => {
    const result = await copyOwnPhotoOut(
      copyOpts(fakeDrive([photo("k3f9a2", { metadata: { thumb: false } })])),
    );

    expect(result).toEqual({ kind: "no-small-copy" });
  });

  it("no room for the file's size gives no-room and writes no file", async () => {
    const seen: number[] = [];
    const result = await copyOwnPhotoOut(
      copyOpts(fakeDrive([photo("k3f9a2")]), {
        hasRoom: (bytes) => {
          seen.push(bytes);
          return false;
        },
      }),
    );

    expect(result).toEqual({ kind: "no-room" });
    expect(seen).toEqual([BYTES.length]);
    expect(readdirSync(join(shared, "b1"))).toEqual([]);
  });

  it("a photo of a cancelled share, still on its way, leaves the next share's files alone", async () => {
    const drive = fakeDrive([photo("k3f9a2")]);
    const late = copyOwnPhotoOut(copyOpts(drive, { batch: "cancelled" }));
    const next = copyOwnPhotoOut(copyOpts(drive, { batch: "next" }));

    expect((await late).kind).toBe("failed");
    expect((await next).kind).toBe("copied");
    expect(readdirSync(shared)).toEqual(["next"]);
    expect(readdirSync(join(shared, "next"))).toHaveLength(1);
  });

  it("a share whose first photo cannot go still clears the share before it", async () => {
    mkdirSync(join(shared, "old"), { recursive: true });

    await copyOwnPhotoOut(copyOpts(fakeDrive([])));

    expect(existsSync(join(shared, "old"))).toBe(false);
  });

  it("a batch folder that does not exist yet clears the shared folder first", async () => {
    mkdirSync(join(shared, "old"), { recursive: true });
    writeFileSync(join(shared, "old", "a.jpg"), "x");
    writeFileSync(join(shared, "stray.jpg"), "x");

    const result = await copyOwnPhotoOut(copyOpts(fakeDrive([photo("k3f9a2")]), { batch: "new" }));

    expect(result.kind).toBe("copied");
    expect(existsSync(join(shared, "old"))).toBe(false);
    expect(existsSync(join(shared, "stray.jpg"))).toBe(false);
    expect(existsSync(join(shared, "new"))).toBe(true);
  });

  it("reads the whole file with the output wait limit", async () => {
    const drive = fakeDrive([photo("k3f9a2")]);
    const original = drive.readRange.bind(drive);
    const seen: unknown[] = [];
    drive.readRange = (file: string, readOptions) => {
      seen.push(readOptions);
      return original(file, readOptions);
    };

    await copyOwnPhotoOut(copyOpts(drive));

    expect(seen).toEqual([{ start: 0, end: Infinity, timeoutMs: OUT_WAIT_MS }]);
  });

  it("a photo that is missing when read fails with missing", async () => {
    const reads = { [`${DRIVE_PATH_PHOTOS}/k3f9a2.jpg`]: { kind: "missing" } as const };
    const result = await copyOwnPhotoOut(copyOpts(fakeDrive([photo("k3f9a2")], { reads })));

    expect(result).toEqual({ kind: "failed", reason: "missing" });
  });

  it("a photo whose bytes time out when read fails with timedOut", async () => {
    const reads = { [`${DRIVE_PATH_PHOTOS}/k3f9a2.jpg`]: { kind: "timedOut" } as const };
    const result = await copyOwnPhotoOut(copyOpts(fakeDrive([photo("k3f9a2")], { reads })));

    expect(result).toEqual({ kind: "failed", reason: "timedOut" });
  });

  it("an empty photo fails with empty", async () => {
    const reads = {
      [`${DRIVE_PATH_PHOTOS}/k3f9a2.jpg`]: { kind: "outside", size: 0, metadata: {} } as const,
    };
    const result = await copyOwnPhotoOut(copyOpts(fakeDrive([photo("k3f9a2")], { reads })));

    expect(result).toEqual({ kind: "failed", reason: "empty" });
  });

  it("a copy is written under a .part name and renamed to its share name only when whole", async () => {
    const name = sharedOutName(photo("k3f9a2"));
    const folder = join(shared, "b1");
    let partPath = "";
    let finalExisted = true;
    const result = await copyOwnPhotoOut(
      copyOpts(fakeDrive([photo("k3f9a2")]), {
        writeFile: (source, target) => {
          partPath = target;
          finalExisted = existsSync(join(folder, name));
          return writeChunks(source, target);
        },
      }),
    );

    expect(partPath).toBe(join(folder, `${name}.part`));
    expect(finalExisted).toBe(false);
    expect(result).toEqual({ kind: "copied", name });
    expect(readdirSync(folder)).toEqual([name]);
    expect(readFileSync(join(folder, name))).toEqual(BYTES);
  });

  it("a copy that writes fewer bytes than the photo has is removed and fails with the counts", async () => {
    const readable = Readable.from([BYTES]);
    const stream = readable as unknown as RangeStream;
    const size = BYTES.length;
    const reads = {
      [`${DRIVE_PATH_PHOTOS}/k3f9a2.jpg`]: {
        kind: "open",
        size,
        metadata: { thumb: true },
        start: 0,
        end: size - 1,
        stream,
      } as const,
    };
    const result = await copyOwnPhotoOut(
      copyOpts(fakeDrive([photo("k3f9a2")], { reads }), {
        writeFile: async (source, target) => {
          await writeChunks(source, target);
          return size - 1;
        },
      }),
    );
    const counts = `${size - 1} of ${size}`;

    expect(result).toEqual({ kind: "failed", reason: `copy: ${counts} bytes` });
    expect(readdirSync(join(shared, "b1"))).toEqual([]);
    expect(readable.destroyed).toBe(true);
  });

  it("a write that throws halfway leaves no .part and fails with the error text", async () => {
    const result = await copyOwnPhotoOut(
      copyOpts(fakeDrive([photo("k3f9a2")]), {
        writeFile: (_source, target) => {
          writeFileSync(target, "half");
          throw new Error("disk gone");
        },
      }),
    );

    expect(result).toEqual({ kind: "failed", reason: "disk gone" });
    expect(readdirSync(join(shared, "b1"))).toEqual([]);
  });

  it("a write that fails with ENOSPC gives no-room and leaves no .part", async () => {
    const result = await copyOwnPhotoOut(
      copyOpts(fakeDrive([photo("k3f9a2")]), {
        writeFile: (_source, target) => {
          writeFileSync(target, "half");
          throw Object.assign(new Error("write ENOSPC"), { code: "ENOSPC" });
        },
      }),
    );

    expect(result).toEqual({ kind: "no-room" });
    expect(readdirSync(join(shared, "b1"))).toEqual([]);
  });

  it("a write whose message says no space left gives no-room", async () => {
    const result = await copyOwnPhotoOut(
      copyOpts(fakeDrive([photo("k3f9a2")]), {
        writeFile: () => {
          throw new Error("No space left on device");
        },
      }),
    );

    expect(result).toEqual({ kind: "no-room" });
  });

  it("the same photo asked for twice in one batch gets the same name and one file", async () => {
    const drive = fakeDrive([photo("k3f9a2")]);

    const first = await copyOwnPhotoOut(copyOpts(drive));
    const second = await copyOwnPhotoOut(copyOpts(drive));

    expect(first.kind).toBe("copied");
    expect(second).toEqual(first);
    expect(readdirSync(join(shared, "b1"))).toHaveLength(1);
  });
});

describe("sharedOutName", () => {
  it("takes the date and time from takenAt", () => {
    const name = sharedOutName(photo("k3f9a2", { metadata: { takenAt: "2024-07-01T12:00:00Z" } }));

    expect(name).toBe("justus-2024-07-01-120000-k3f9a2.jpg");
  });

  it("falls back to addedAt in UTC when takenAt does not read as a stamp", () => {
    const addedAt = Date.UTC(2024, 6, 1, 12, 0, 0);
    const name = sharedOutName(photo("k3f9a2", { metadata: { takenAt: "yesterday", addedAt } }));

    expect(name).toBe("justus-2024-07-01-120000-k3f9a2.jpg");
  });

  it("is justus-<id>.<ext> when neither date reads", () => {
    const name = sharedOutName(photo("k3f9a2", { metadata: { addedAt: Number.NaN } }));

    expect(name).toBe("justus-k3f9a2.jpg");
  });

  it("keeps the last six a-z or 0-9 characters of the id, lowercased", () => {
    expect(sharedOutName(photo("Xk-3F9a2b"))).toBe("justus-3f9a2b.jpg");
  });

  it("gives two photos taken in the same second different names", () => {
    const metadata = { takenAt: "2024-07-01T12:00:00Z" };

    expect(sharedOutName(photo("aaaaa1", { metadata }))).not.toBe(
      sharedOutName(photo("aaaaa2", { metadata })),
    );
  });

  it("uses photo for the id when it has no a-z or 0-9 character", () => {
    expect(sharedOutName(photo("--_"))).toBe("justus-photo.jpg");
  });

  it("keeps a known extension lowercased in any casing and makes any other one jpg", () => {
    for (const ext of ["JPG", "png", "Gif", "WEBP", "HEIC", "mp4"]) {
      const name = sharedOutName(photo("k3f9a2", { ext: `.${ext}` }));
      expect(name.endsWith(`.${ext.toLowerCase()}`)).toBe(true);
    }
    expect(sharedOutName(photo("k3f9a2", { ext: ".bmp" }))).toBe("justus-k3f9a2.jpg");
    expect(sharedOutName(photo("k3f9a2", { ext: "" }))).toBe("justus-k3f9a2.jpg");
  });

  it("always matches the share name pattern, whatever the id's characters", () => {
    const stamped = { metadata: { takenAt: "2024-07-01T12:00:00Z" }, ext: ".PNG" };
    for (const id of ["k3f9a2", "A-b_c d", "é!?#+", "--", "x"]) {
      expect(sharedOutName(photo(id))).toMatch(SHARE_NAME);
      expect(sharedOutName(photo(id, stamped))).toMatch(SHARE_NAME);
    }
  });
});

describe("clearSharedOut", () => {
  it("a missing folder is left alone and nothing is created", () => {
    expect(() => clearSharedOut(shared, { fs: files, path: paths })).not.toThrow();
    expect(existsSync(shared)).toBe(false);
  });

  it("everything in the folder goes, folders with their files, and the folder stays", () => {
    mkdirSync(join(shared, "a"), { recursive: true });
    writeFileSync(join(shared, "a", "x.jpg"), "x");
    writeFileSync(join(shared, "y.jpg"), "y");

    clearSharedOut(shared, { fs: files, path: paths });

    expect(existsSync(shared)).toBe(true);
    expect(readdirSync(shared)).toEqual([]);
  });

  it("a file that cannot be removed is left and the others still go", () => {
    mkdirSync(join(shared, "a"), { recursive: true });
    writeFileSync(join(shared, "a", "x.jpg"), "x");
    writeFileSync(join(shared, "stuck.jpg"), "x");
    writeFileSync(join(shared, "b.jpg"), "x");
    const stubborn = {
      ...files,
      rmSync: (target: string, removeOptions?: Parameters<typeof rmSync>[1]) => {
        if (target.endsWith("stuck.jpg")) throw new Error("EBUSY");
        rmSync(target, removeOptions);
      },
    } as unknown as CopyOutOptions["fs"];

    expect(() => clearSharedOut(shared, { fs: stubborn, path: paths })).not.toThrow();
    expect(readdirSync(shared)).toEqual(["stuck.jpg"]);
  });

  it("never throws when the folder cannot be read", () => {
    const unreadable = {
      ...files,
      readdirSync: () => {
        throw new Error("EACCES");
      },
    };

    expect(() => clearSharedOut(shared, { fs: unreadable, path: paths })).not.toThrow();
  });
});
