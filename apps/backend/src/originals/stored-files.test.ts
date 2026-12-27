import type { HolderMark } from "@justus/core";
import { expect, test } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { createFakeDriveStore, addFakeNode, createFakeHub } from "../../test/fakes/fake-world.ts";
import type { StoredFile } from "./storage-report.ts";
import { type AlbumFiles, filesHere, sizeOfFolder } from "./stored-files.ts";

async function allOf(album: AlbumFiles): Promise<StoredFile[]> {
  const files: StoredFile[] = [];
  for await (const file of filesHere(album)) files.push(file);
  return files;
}

test("counts photos, videos and grid pictures that are here, and marks only originals", async () => {
  const hub = createFakeHub();
  const drive = await createFakeDriveStore({ hub, node: addFakeNode(hub) }).openOwn("trip");
  await drive.put("/photos/beach.heic", Buffer.alloc(300), { metadata: { original: { v: 1 } } });
  await drive.put("/photos/film.mp4", Buffer.alloc(200), { metadata: { video: {} } });
  await drive.put("/thumbs/beach.jpg", Buffer.alloc(10));
  await drive.put("/photos/cabin.heic", Buffer.alloc(400), { metadata: { original: { v: 1 } } });
  await drive.clear("/photos/cabin.heic");
  const marks = new Map<string, HolderMark>([
    ["beach", "onlyHere"],
    ["film", "elsewhere"],
  ]);

  const files = await allOf({ drives: [drive], marks: () => Promise.resolve(marks) });

  expect(files.map(({ mark }) => mark)).toEqual(["onlyHere", undefined, undefined]);
  expect(files.reduce((sum, { bytesHere }) => sum + bytesHere, 0)).toBe(510);
});

test("a list that is not on this phone counts as nothing", async () => {
  const drive = {
    bytesHere: () => Promise.resolve(1),
    list() {
      throw new Error("not here");
    },
  };
  expect(await allOf({ drives: [drive], marks: () => Promise.resolve(undefined) })).toEqual([]);
});

test("sizes a folder with what is in its folders", () => {
  const files = createFakeFiles();
  files.mkdirSync("/data/store/deep", { recursive: true });
  files.writeFileSync("/data/one", "123");
  files.writeFileSync("/data/store/deep/two", "12345");
  expect(sizeOfFolder(files, { folder: "/data" })).toBe(8);
  expect(sizeOfFolder(files, { folder: "/elsewhere" })).toBe(0);
});
