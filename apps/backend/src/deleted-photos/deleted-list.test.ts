import { expect, test } from "vite-plus/test";
import { keptPhotosFromJson, keptPhotosToJson } from "./deleted-list";

const PHOTO = {
  id: "0a1b",
  name: "justus-2026-07-01-120000-k3f9a2.jpg",
  album: "Summer house",
  isVideo: false,
  file: "0a1b.jpg",
  thumb: "0a1b.thumb.jpg",
  endsAt: 1_000,
};
const { thumb: _thumb, ...NO_PICTURE } = PHOTO;

function read(photos: unknown) {
  return keptPhotosFromJson({ version: 1, photos });
}

test("the list comes back as it was saved", () => {
  const saved = JSON.stringify(keptPhotosToJson([PHOTO, NO_PICTURE]));
  expect(keptPhotosFromJson(JSON.parse(saved))).toEqual([PHOTO, NO_PICTURE]);
});

test("a file name that leaves the folder is never read or deleted", () => {
  expect(read([{ ...PHOTO, file: "../justus.json" }])).toBeUndefined();
  expect(read([{ ...PHOTO, name: "a/b.jpg" }])).toBeUndefined();
  expect(read([{ ...PHOTO, thumb: "../justus.json" }])).toEqual([NO_PICTURE]);
});

test.each([[null], [{ version: 2, photos: [] }], [{ version: 1 }]])("%j is no list", (parsed) => {
  expect(keptPhotosFromJson(parsed)).toBeUndefined();
});

test("a photo without an end is no list, as the others would be lost with the next save", () => {
  expect(read([PHOTO, { ...PHOTO, endsAt: "soon" }])).toBeUndefined();
});
