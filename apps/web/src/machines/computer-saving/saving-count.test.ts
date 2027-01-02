import type { ComputerAlbumCount, ComputerSaving, OwnComputer } from "@justus/core";
import { expect, test } from "vite-plus/test";

import { savedHere, savedThere, savingStage } from "./saving-count";

function albumOf(id: string, overrides: Partial<ComputerAlbumCount> = {}): ComputerAlbumCount {
  return { id, photosLeft: 0, ...overrides };
}

function savingOf(overrides: Partial<ComputerSaving> = {}): ComputerSaving {
  return {
    albums: 1,
    albumsLeft: 0,
    photos: 10,
    photosLeft: 0,
    isPhoneConnected: true,
    ...overrides,
  };
}

const PHOTOS = ["a", "a", "b", "c"].map((folderId) => ({
  folderId,
  mine: false,
}));

test("savedThere is undefined without saves or without albums", () => {
  const albums: OwnComputer["albums"] = [albumOf("a")];
  expect(savedThere({ albums }, { photos: PHOTOS, saves: undefined })).toBeUndefined();
  const saves = { photosLeft: 1, albumsLeft: 0 };
  expect(savedThere({ albums: undefined }, { photos: PHOTOS, saves })).toBeUndefined();
});

test("savedThere is undefined when nothing is left", () => {
  const albums = [albumOf("a")];
  const saves = { photosLeft: 0, albumsLeft: 0 };
  expect(savedThere({ albums }, { photos: PHOTOS, saves })).toBeUndefined();
});

test("savedThere total is the photos of its albums less notKept", () => {
  const albums = [albumOf("a"), albumOf("b")];
  const saves = { photosLeft: 0, albumsLeft: 1, notKept: 1 };
  expect(savedThere({ albums }, { photos: PHOTOS, saves })).toEqual({ saved: 2, total: 2 });
});

test("savedThere is undefined when the total is 0 or less", () => {
  const albums = [albumOf("c")];
  const saves = { photosLeft: 0, albumsLeft: 1, notKept: 1 };
  expect(savedThere({ albums }, { photos: PHOTOS, saves })).toBeUndefined();
  const none = [albumOf("z")];
  expect(
    savedThere({ albums: none }, { photos: PHOTOS, saves: { photosLeft: 1, albumsLeft: 0 } }),
  ).toBeUndefined();
});

test("savedThere takes left from what the computer said of each album", () => {
  const albums = [albumOf("a", { photosLeft: 1 }), albumOf("b")];
  const saves = { photosLeft: 1, albumsLeft: 0 };
  expect(savedThere({ albums }, { photos: PHOTOS, saves })).toEqual({ saved: 2, total: 3 });
});

test("savedThere also counts every photo of an album whose photosLeft is unset as left", () => {
  const albums = [albumOf("a"), albumOf("b", { photosLeft: undefined })];
  expect(
    savedThere({ albums }, { photos: PHOTOS, saves: { photosLeft: 0, albumsLeft: 1 } }),
  ).toEqual({
    saved: 2,
    total: 3,
  });
});

test("savedThere leaves an album that is off out of both total and left", () => {
  const albums = [albumOf("a"), albumOf("b", { isOff: true, photosLeft: 1 })];
  const saves = { photosLeft: 1, albumsLeft: 0 };
  expect(savedThere({ albums }, { photos: PHOTOS, saves })).toEqual({ saved: 2, total: 2 });
});

test("savedThere saved is the total less left, never below 0", () => {
  const albums = [albumOf("a", { photosLeft: 5 }), albumOf("b")];
  const saves = { photosLeft: 5, albumsLeft: 0 };
  expect(savedThere({ albums }, { photos: PHOTOS, saves })).toEqual({ saved: 0, total: 3 });
});

test("savingStage is getting without the albums of the phone", () => {
  expect(savingStage(undefined)).toBe("getting");
});

test("savingStage is getting while albums are left and none is known", () => {
  expect(savingStage(savingOf({ albumsLeft: 1, photos: 0 }))).toBe("getting");
});

test("savingStage is saving while photos or albums are left", () => {
  expect(savingStage(savingOf({ photosLeft: 1 }))).toBe("saving");
  expect(savingStage(savingOf({ albumsLeft: 1, photos: 3 }))).toBe("saving");
});

test("savingStage is done when nothing is left, also without any album", () => {
  expect(savingStage(savingOf())).toBe("done");
  expect(savingStage(savingOf({ albums: 0, photos: 0 }))).toBe("done");
});

test("savedHere is undefined when photos is 0", () => {
  expect(savedHere(savingOf({ photos: 0 }))).toBeUndefined();
});

test("savedHere total is photos and saved is photos less photosLeft", () => {
  expect(savedHere(savingOf({ photos: 10, photosLeft: 4 }))).toEqual({ saved: 6, total: 10 });
});

test("savedHere saved never goes below 0", () => {
  expect(savedHere(savingOf({ photos: 2, photosLeft: 5 }))).toEqual({ saved: 0, total: 2 });
});

test("a photo of this phone that the count is without is left, until a count is with it", () => {
  const added = { folderId: "a", mine: true, driveVersion: 5 };
  const photos = [...PHOTOS, { ...added, driveVersion: 4 }, added];
  function savedWith(count: Partial<ComputerAlbumCount>) {
    const saves = { photosLeft: 1, albumsLeft: 0 };
    return savedThere({ albums: [albumOf("a", count)] }, { photos, saves })?.saved;
  }
  const none = { photosLeft: 0, readTo: 3 };
  const one = { photosLeft: 1, readTo: 4 };
  const all = { photosLeft: 1, readTo: 5 };
  expect([none, one, all].map(savedWith)).toEqual([2, 2, 3]);
});
