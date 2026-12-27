import { expect, test } from "vite-plus/test";
import { readStorage, type StoredAlbum, type StoredFile } from "./storage-report.ts";

function albumOf(album: Partial<StoredAlbum>, files: StoredFile[]): StoredAlbum {
  return {
    folderId: "trip",
    name: "Trip",
    kind: "copies",
    isArchived: false,
    ...album,
    async *files() {
      yield* await Promise.resolve(files);
    },
  };
}

const sizes = {
  totalBytes: () => 9000,
  freeBytes: () => 5000,
  cacheBytes: () => 70,
  isLocked: () => Promise.resolve(false),
};

test("every album is listed, largest first, and originals are counted by who else has them", async () => {
  const report = await readStorage({
    ...sizes,
    albums: () => [
      albumOf({ isArchived: true }, [{ bytesHere: 10 }, { bytesHere: 5 }]),
      albumOf({ folderId: "home", name: "Home", kind: "originals" }, [
        { bytesHere: 100, mark: "elsewhere" },
        { bytesHere: 200, mark: "elsewhere" },
        { bytesHere: 40, mark: "onlyHere" },
        { bytesHere: 7 },
      ]),
    ],
    clearing: () => undefined,
    cleared: { isCleanupOwed: () => false },
  });
  expect(report).toStrictEqual({
    totalBytes: 9000,
    freeBytes: 5000,
    cacheBytes: 70,
    albums: [
      {
        folderId: "home",
        name: "Home",
        kind: "originals",
        isArchived: false,
        bytes: 347,
        marks: {
          elsewhere: { count: 2, bytes: 300 },
          notSeenLately: { count: 0, bytes: 0 },
          onlyHere: { count: 1, bytes: 40 },
        },
      },
      { folderId: "trip", name: "Trip", kind: "copies", isArchived: true, bytes: 15 },
    ],
  });
});

test("it says what is being cleared, that space is still owed, and that Justus must start again", async () => {
  const clearing = { folderId: "trip", done: 200, total: 450 };
  const report = await readStorage({
    ...sizes,
    albums: () => [],
    clearing: () => clearing,
    cleared: { isCleanupOwed: () => true },
    isLocked: () => Promise.resolve(true),
  });
  expect(report).toMatchObject({ clearing, isSpaceOwed: true, needsRestart: true });
});
