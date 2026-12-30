import { join } from "node:path";
import { Readable } from "node:stream";
import { beforeEach, expect, test } from "vite-plus/test";
import { createFakeFiles, type FakeFiles } from "../../test/fakes/fake-files.ts";
import type {
  Drive,
  DriveEntry,
  ReadRangeOptions,
  WholeHere,
  WholeHereOptions,
} from "../ports/drive-store.ts";
import type { KeptPhotos, LeftFile } from "./deleted-list.ts";
import {
  createDeletedPhotos,
  DELETED_PHOTO_KEPT_MS,
  type DeletedFromAlbum,
  type DeletedPhotosPorts,
} from "./deleted-photos.ts";

const DIR = "/justus/deleted-photos";
const DOWNLOADS = "/home/downloads";
const NOW = 1_000_000;
const DAY = 24 * 60 * 60_000;

let files: FakeFiles;
let list: KeptPhotos;
let ended: readonly string[];
let left: readonly LeftFile[];
let changes: number;

beforeEach(() => {
  files = createFakeFiles();
  files.mkdirSync("/justus", { recursive: true });
  list = [];
  ended = [];
  left = [];
  changes = 0;
});

interface DriveOptions {
  /** What is in each file, by path. */
  sha256?: Readonly<Record<string, string>>;
  /** Files with only their entry on this computer. */
  notHere?: readonly string[];
}

/** A drive with these files; each holds its own path. */
function driveWith(paths: readonly string[], options: DriveOptions = {}): Drive {
  const { notHere = [], sha256 = {} } = options;
  const entries: DriveEntry[] = paths.map((path) => ({
    path,
    size: path.length,
    metadata: path in sha256 ? { sha256: sha256[path] } : {},
  }));
  const drive = {
    key: "ada",
    async *list(dir: string) {
      yield* entries.filter(({ path }) => path.startsWith(dir));
    },
    deletedSince: () => Promise.resolve([]),
    async wholeHere(path: string): Promise<WholeHere> {
      return paths.includes(path) && !notHere.includes(path) ? "here" : "notHere";
    },
    async readRange(path: string) {
      if (!paths.includes(path)) return { kind: "missing" };
      if (notHere.includes(path)) return { kind: "timedOut" };
      return { kind: "open", size: path.length, stream: Readable.from([Buffer.from(path)]) };
    },
  };
  return drive as unknown as Drive;
}

async function writeFile(source: AsyncIterable<Uint8Array>, to: string): Promise<number> {
  const parts: Uint8Array[] = [];
  for await (const part of source) parts.push(part);
  const bytes = Buffer.concat(parts);
  files.writeFileSync(to, bytes);
  return bytes.length;
}

function deletedPhotos(options: Partial<DeletedPhotosPorts> = {}) {
  return createDeletedPhotos({
    dir: DIR,
    kept: {
      load: () => ({ photos: list, ended, left }),
      save: (saved) => void ({ photos: list, ended, left } = saved),
    },
    files,
    paths: { join },
    digest: (text) => Buffer.from(text).toString("hex").slice(-32),
    hashFile: async (path) => files.readFileSync(path).toString(),
    hasRoom: () => true,
    writeFile: writeFile as unknown as DeletedPhotosPorts["writeFile"],
    changed: () => void (changes += 1),
    now: () => NOW,
    log() {},
    ...options,
  });
}

const BEACH = "/photos/beach.jpg";
const BEACH_THUMB = "/thumbs/beach.jpg";
const DUCK = "/photos/duck.jpg";
const CLIP = "/photos/clip.mp4";

interface DeletedOptions extends Partial<DeletedFromAlbum> {
  /** The drive when the computer looked last. */
  before?: Drive;
  /** The drive at later versions. */
  versions?: Readonly<Record<number, Drive>>;
}

function deleted(options: DeletedOptions): DeletedFromAlbum {
  const { before, versions, ...rest } = options;
  return {
    album: "Summer house",
    live: driveWith([DUCK]),
    ...(before ? { since: 1 } : {}),
    async openAt(version) {
      const drive = version === 1 ? before : versions?.[version];
      if (!drive) throw new Error(`no version ${version}`);
      return drive;
    },
    release: () => Promise.resolve(),
    paths: new Set([DUCK]),
    removedIds: new Set(),
    ...rest,
  };
}

function textIn(file: string): string {
  return String(files.readFileSync(join(DIR, file)));
}

test("what is gone from the drive stays for 30 days, with its small picture", async () => {
  const before = driveWith([BEACH, BEACH_THUMB, DUCK]);
  expect(await deletedPhotos().keep(deleted({ before }))).toBe(true);
  expect(list).toHaveLength(1);
  const [photo] = list;
  expect(photo).toMatchObject({
    album: "Summer house",
    isVideo: false,
    endsAt: NOW + DELETED_PHOTO_KEPT_MS,
  });
  expect(textIn(photo?.file ?? "")).toBe(BEACH);
  expect(textIn(photo?.thumb ?? "")).toBe(BEACH_THUMB);
  expect(changes).toBe(1);
});

test("what the Admin took out stays too, though the drive still has it", async () => {
  const live = driveWith([BEACH, DUCK]);
  const paths = new Set([BEACH, DUCK]);
  await deletedPhotos().keep(deleted({ live, paths, removedIds: new Set(["beach"]) }));
  expect(list.map(({ file }) => textIn(file))).toEqual([BEACH]);
});

test("a photo is put aside once, however often it is looked at", async () => {
  const before = driveWith([BEACH, DUCK]);
  const photos = deletedPhotos();
  await photos.keep(deleted({ before }));
  await photos.keep(deleted({ before }));
  expect(list).toHaveLength(1);
  expect(changes).toBe(1);
});

test("a video is one, also without a picture", async () => {
  await deletedPhotos().keep(deleted({ before: driveWith([CLIP, DUCK]) }));
  expect(list).toMatchObject([{ isVideo: true }]);
  expect(list[0]?.thumb).toBeUndefined();
});

test("an original that was added again is not deleted", async () => {
  const sha256 = { [BEACH]: "aa", "/photos/again.jpg": "aa" };
  const before = driveWith([BEACH, DUCK], { sha256 });
  const live = driveWith(["/photos/again.jpg", DUCK], { sha256 });
  const paths = new Set(["/photos/again.jpg", DUCK]);
  expect(await deletedPhotos().keep(deleted({ before, live, paths }))).toBe(true);
  expect(list).toEqual([]);
});

test("photos that came and went since the last look stay too", async () => {
  const between = { path: CLIP, size: CLIP.length, metadata: {}, version: 7 };
  const live = { ...driveWith([DUCK]), deletedSince: () => Promise.resolve([between]) };
  const versions = { 7: driveWith([CLIP, DUCK]) };
  const before = driveWith([DUCK]);
  expect(await deletedPhotos().keep(deleted({ before, live, versions }))).toBe(true);
  expect(list).toMatchObject([{ isVideo: true }]);
});

test("a drive that cannot be opened as it was says no", async () => {
  const none = deleted({ since: 3 });
  expect(await deletedPhotos().keep(none)).toBe(false);
});

test("a file of a kind that Justus doesn't know keeps its ending", async () => {
  await deletedPhotos().keep(deleted({ before: driveWith(["/photos/scan.bin", DUCK]) }));
  expect(list).toMatchObject([{ name: "justus-scan.bin", file: expect.stringMatching(/\.bin$/) }]);
});

test("a delete that arrives while the photos are looked at waits for the next time", async () => {
  const before = driveWith([BEACH, CLIP, DUCK]);
  // The clip goes from the drive as well, but not yet from what stays.
  const paths = new Set([CLIP, DUCK]);
  await deletedPhotos().keep(deleted({ before, paths }));
  expect(list).toMatchObject([{ isVideo: false }]);
});

test("a photo this computer never had holds nothing up", async () => {
  const before = driveWith([BEACH, CLIP, DUCK], { notHere: [BEACH] });
  expect(await deletedPhotos().keep(deleted({ before }))).toBe(true);
  expect(list).toMatchObject([{ isVideo: true }]);
});

test("a full disk says no, so nothing is cleared before there is room", async () => {
  const before = driveWith([BEACH, DUCK]);
  expect(await deletedPhotos({ hasRoom: () => false }).keep(deleted({ before }))).toBe(false);
  expect(list).toEqual([]);
  expect(await deletedPhotos().keep(deleted({ before }))).toBe(true);
  expect(list).toHaveLength(1);
});

test("a photo that has no room, or whose old version cannot be opened, does not hold up the others", async () => {
  const before = driveWith([BEACH, CLIP, DUCK]);
  const isThrowing = {
    ...before,
    wholeHere: (path: string, options: WholeHereOptions) =>
      path === BEACH ? Promise.reject(new Error("closed")) : before.wholeHere(path, options),
  } as Drive;
  expect(await deletedPhotos().keep(deleted({ before: isThrowing }))).toBe(false);
  expect(list).toMatchObject([{ isVideo: true }]);
  expect(await deletedPhotos().keep(deleted({ before }))).toBe(true);
  expect(list).toMatchObject([{ isVideo: false }, { isVideo: true }]);
});

test("a file cut short says no and leaves no part of itself", async () => {
  const before = driveWith([BEACH, DUCK]);
  const cutShort = async (_source: unknown, to: string) => {
    files.writeFileSync(to, "/ph");
    return 3;
  };
  expect(await deletedPhotos({ writeFile: cutShort }).keep(deleted({ before }))).toBe(false);
  expect(list).toEqual([]);
  expect(files.readdirSync(DIR)).toEqual([]);
});

test("the photos asked for are copied to the folder, and stay here", async () => {
  const photos = deletedPhotos();
  await photos.keep(deleted({ before: driveWith([BEACH, CLIP, DUCK]) }));
  const beach = list.find(({ isVideo }) => !isVideo);
  const ids = [beach?.id ?? "", "gone"];
  expect(await photos.saveTo({ ids, dir: DOWNLOADS })).toEqual({ saved: 1, failed: 1 });
  expect(files.readdirSync(DOWNLOADS)).toEqual([beach?.name]);
  expect(await photos.saveTo({ dir: DOWNLOADS })).toEqual({ saved: 2, failed: 0 });
  expect(files.readdirSync(DOWNLOADS)).toHaveLength(2);
  expect(list).toHaveLength(2);
});

test("a copy the person changed stays, and the photo is saved next to it once", async () => {
  await deletedPhotos().keep(deleted({ before: driveWith([BEACH]) }));
  const [{ name }] = list;
  const photos = deletedPhotos();
  await photos.saveTo({ dir: DOWNLOADS });
  files.writeFileSync(join(DOWNLOADS, name), "with a hat on");
  expect(await photos.saveTo({ dir: DOWNLOADS })).toEqual({ saved: 1, failed: 0 });
  expect(await photos.saveTo({ dir: DOWNLOADS })).toEqual({ saved: 1, failed: 0 });
  expect(files.readFileSync(join(DOWNLOADS, name)).toString()).toBe("with a hat on");
  const second = name.replace(/(\.\w+)$/, " (2)$1");
  expect(files.readdirSync(DOWNLOADS).toSorted()).toEqual([name, second].toSorted());
});

test("another file of the same name and size stays, and the photo is saved next to it once", async () => {
  await deletedPhotos().keep(deleted({ before: driveWith([BEACH]) }));
  const [{ name }] = list;
  files.mkdirSync(DOWNLOADS, { recursive: true });
  const other = BEACH.replace("beach", "sleep");
  files.writeFileSync(join(DOWNLOADS, name), other);
  const photos = deletedPhotos();
  expect(await photos.saveTo({ dir: DOWNLOADS })).toEqual({ saved: 1, failed: 0 });
  expect(await photos.saveTo({ dir: DOWNLOADS })).toEqual({ saved: 1, failed: 0 });
  const second = name.replace(/(\.\w+)$/, " (2)$1");
  expect(files.readdirSync(DOWNLOADS)).toHaveLength(2);
  expect(files.readFileSync(join(DOWNLOADS, name)).toString()).toBe(other);
  expect(files.readFileSync(join(DOWNLOADS, second)).toString()).toBe(BEACH);
});

test("a photo that could not be copied is told, and leaves no part of itself", async () => {
  await deletedPhotos().keep(deleted({ before: driveWith([BEACH, DUCK]) }));
  const photos = deletedPhotos({ writeFile: () => Promise.reject(new Error("disk full")) });
  expect(await photos.saveTo({ dir: DOWNLOADS })).toEqual({ saved: 0, failed: 1 });
  expect(files.readdirSync(DOWNLOADS)).toEqual([]);
});

/** The computer looks once a day, on each of the first `days` days. */
function lookDaily(days: number): void {
  for (let day = 1; day <= days; day++) deletedPhotos({ now: () => NOW + day * DAY }).endOld();
}

test("after 30 days the files go, and not before", async () => {
  await deletedPhotos().keep(deleted({ before: driveWith([BEACH, BEACH_THUMB, DUCK]) }));
  lookDaily(29);
  deletedPhotos({ now: () => NOW + DELETED_PHOTO_KEPT_MS - 1 }).endOld();
  expect(files.readdirSync(DIR)).toHaveLength(2);
  deletedPhotos({ now: () => NOW + DELETED_PHOTO_KEPT_MS }).endOld();
  expect(files.readdirSync(DIR)).toEqual([]);
  expect(list).toEqual([]);
  expect(changes).toBe(32);
});

test("a clock that was wrong when a photo was put aside does not end its 30 days at once", async () => {
  let now = NOW;
  const photos = deletedPhotos({ now: () => now });
  await photos.keep(deleted({ before: driveWith([BEACH, DUCK]) }));
  now += 60 * DAY;
  photos.endOld();
  expect(list[0]?.endsAt).toBe(now + 29 * DAY);
  expect(textIn(list[0]?.file ?? "")).toBe(BEACH);
});

test("what the Admin took out and is still on the drive does not come back after its 30 days", async () => {
  const live = driveWith([BEACH, DUCK]);
  const paths = new Set([BEACH, DUCK]);
  const taken = deleted({ live, paths, removedIds: new Set(["beach"]) });
  await deletedPhotos().keep(taken);
  lookDaily(30);
  expect(list).toEqual([]);
  expect(await deletedPhotos().keep(taken)).toBe(true);
  expect(list).toEqual([]);
  // Its adder's phone is back and deletes it.
  expect(await deletedPhotos().keep(deleted({ before: live }))).toBe(true);
  expect(list).toEqual([]);
});

test("nothing may be cleared while a photo that is here is not read in time", async () => {
  const before = driveWith([BEACH, DUCK]);
  const isSlow = { ...before, readRange: () => Promise.resolve({ kind: "timedOut" }) };
  expect(await deletedPhotos().keep(deleted({ before: isSlow as unknown as Drive }))).toBe(false);
  expect(await deletedPhotos().keep(deleted({ before }))).toBe(true);
  expect(list).toHaveLength(1);
});

test("nothing may be cleared while a photo that may be here cannot be read, and the others are kept", async () => {
  const before = driveWith([BEACH, CLIP, DUCK]);
  const isUnreadable = {
    ...before,
    wholeHere: (path: string, options: WholeHereOptions) =>
      path === BEACH ? Promise.resolve("unknown") : before.wholeHere(path, options),
    readRange: (path: string, options: ReadRangeOptions) =>
      path === BEACH ? Promise.resolve({ kind: "timedOut" }) : before.readRange(path, options),
  } as Drive;
  expect(await deletedPhotos().keep(deleted({ before: isUnreadable }))).toBe(false);
  expect(list).toMatchObject([{ isVideo: true }]);
  expect(await deletedPhotos().keep(deleted({ before }))).toBe(true);
  expect(list).toMatchObject([{ isVideo: false }, { isVideo: true }]);
});

test("a photo is safe on the disk before it gets its name, and then its name is", async () => {
  const steps: string[] = [];
  const opened = new Map([[0, DIR]]);
  const watched: FakeFiles = {
    ...files,
    openSync(path, mode) {
      // The files in memory have no folder that can be opened.
      if (path === DIR) return 0;
      const handle = files.openSync(path, mode);
      opened.set(handle, String(path));
      return handle;
    },
    fsyncSync: (handle) => void steps.push(`sync ${opened.get(handle)}`),
    renameSync(from, to) {
      const name = String(from);
      steps.push(`rename ${name}`);
      files.renameSync(from, to);
    },
  };
  await deletedPhotos({ files: watched }).keep(deleted({ before: driveWith([BEACH, DUCK]) }));
  const kept = join(DIR, list[0]?.file ?? "");
  const part = `${kept}.part`;
  expect(steps).toEqual([`sync ${part}`, `rename ${part}`, `sync ${DIR}`]);
});

test("a file in no list goes 30 days after the computer saw it first", () => {
  files.mkdirSync(DIR);
  files.writeFileSync(join(DIR, "left.jpg.part"), "part");
  deletedPhotos().endOld();
  lookDaily(29);
  expect(files.readdirSync(DIR)).toHaveLength(1);
  lookDaily(30);
  expect(files.readdirSync(DIR)).toEqual([]);
});

test("a clock that jumps ahead does not end the days of a file in no list", () => {
  files.mkdirSync(DIR);
  files.writeFileSync(join(DIR, "left.jpg"), "photo");
  const written = files.statSync(join(DIR, "left.jpg")).mtimeMs;
  for (const days of [60, 120]) {
    deletedPhotos({ now: () => written + days * DAY }).endOld();
    expect(files.readdirSync(DIR)).toEqual(["left.jpg"]);
  }
});

test("two savings run one after the other", async () => {
  await deletedPhotos().keep(deleted({ before: driveWith([BEACH, DUCK]) }));
  let running = 0;
  const photos = deletedPhotos({
    async writeFile(source, to) {
      running += 1;
      expect(running).toBe(1);
      const bytes = await writeFile(source as unknown as AsyncIterable<Uint8Array>, to);
      running -= 1;
      return bytes;
    },
  });
  const both = [photos.saveTo({ dir: DOWNLOADS }), photos.saveTo({ dir: DOWNLOADS })];
  expect(await Promise.all(both)).toEqual([
    { saved: 1, failed: 0 },
    { saved: 1, failed: 0 },
  ]);
});
