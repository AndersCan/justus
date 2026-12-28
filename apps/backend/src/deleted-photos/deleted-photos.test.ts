import { join } from "node:path";
import { Readable } from "node:stream";
import { beforeEach, expect, test } from "vite-plus/test";
import { createFakeFiles, type FakeFiles } from "../../test/fakes/fake-files.ts";
import type { Drive, DriveEntry, WholeHere } from "../ports/drive-store.ts";
import type { KeptPhotos } from "./deleted-list.ts";
import {
  createDeletedPhotos,
  DELETED_PHOTO_KEPT_MS,
  type DeletedFromAlbum,
  type DeletedPhotosPorts,
} from "./deleted-photos.ts";

const DIR = "/justus/deleted-photos";
const DOWNLOADS = "/home/downloads";
const NOW = 1_000_000;

let files: FakeFiles;
let list: KeptPhotos;
let changes: number;

beforeEach(() => {
  files = createFakeFiles();
  files.mkdirSync("/justus", { recursive: true });
  list = [];
  changes = 0;
});

interface DriveOptions {
  /** Files with only their entry on this computer. */
  notHere?: readonly string[];
}

/** A drive with these files; each holds its own path. */
function driveWith(paths: readonly string[], options: DriveOptions = {}): Drive {
  const { notHere = [] } = options;
  const entries: DriveEntry[] = paths.map((path) => ({ path, size: path.length, metadata: {} }));
  const drive = {
    key: "ada",
    async *list(dir: string) {
      yield* entries.filter(({ path }) => path.startsWith(dir));
    },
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
    kept: { load: () => list, save: (photos) => void (list = photos) },
    files,
    paths: { join },
    digest: (text) => Buffer.from(text).toString("hex").slice(-32),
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

function deleted(options: Partial<DeletedFromAlbum>): DeletedFromAlbum {
  return {
    album: "Summer house",
    live: driveWith([DUCK]),
    removedIds: new Set(),
    isEnded: () => false,
    ...options,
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
  await deletedPhotos().keep(deleted({ live, removedIds: new Set(["beach"]) }));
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

test("nothing is put aside when the album itself ends", async () => {
  const before = driveWith([BEACH, DUCK]);
  expect(await deletedPhotos().keep(deleted({ before, isEnded: () => true }))).toBe(true);
  expect(list).toEqual([]);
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

test("a photo that could not be copied is told, and leaves no part of itself", async () => {
  await deletedPhotos().keep(deleted({ before: driveWith([BEACH, DUCK]) }));
  const photos = deletedPhotos({ writeFile: () => Promise.reject(new Error("disk full")) });
  expect(await photos.saveTo({ dir: DOWNLOADS })).toEqual({ saved: 0, failed: 1 });
  expect(files.readdirSync(DOWNLOADS)).toEqual([]);
});

test("after 30 days the files go, and not before", async () => {
  await deletedPhotos().keep(deleted({ before: driveWith([BEACH, BEACH_THUMB, DUCK]) }));
  deletedPhotos({ now: () => NOW + DELETED_PHOTO_KEPT_MS - 1 }).endOld();
  expect(files.readdirSync(DIR)).toHaveLength(2);
  deletedPhotos({ now: () => NOW + DELETED_PHOTO_KEPT_MS }).endOld();
  expect(files.readdirSync(DIR)).toEqual([]);
  expect(list).toEqual([]);
  expect(changes).toBe(2);
});
