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

const LEFT = { file: "3e4f.jpg.part", endsAt: 1_000, countedAt: 500 };

function read(photos: unknown) {
  return keptPhotosFromJson({ version: 1, photos })?.photos;
}

test("the list comes back as it was saved", () => {
  const kept = {
    photos: [{ ...PHOTO, countedAt: 500 }, NO_PICTURE],
    ended: ["0c2d"],
    left: [LEFT],
  };
  const saved = JSON.stringify(keptPhotosToJson(kept));
  expect(keptPhotosFromJson(JSON.parse(saved))).toEqual(kept);
});

test("a file name that leaves the folder is never read or deleted", () => {
  expect(read([{ ...PHOTO, file: "../justus.json" }])).toEqual([]);
  expect(read([{ ...PHOTO, name: "a/b.jpg" }])).toEqual([]);
  expect(read([{ ...PHOTO, thumb: "../justus.json" }])).toEqual([NO_PICTURE]);
});

test.each([[null], [{ version: 2, photos: [] }], [{ version: 1 }]])("%j is no list", (parsed) => {
  expect(keptPhotosFromJson(parsed)).toBeUndefined();
});

test("a list from before files without a photo were counted is read", () => {
  expect(keptPhotosFromJson({ version: 1, photos: [PHOTO] })?.left).toEqual([]);
  const left = [LEFT, { file: "soon.jpg", endsAt: "soon" }, null];
  expect(keptPhotosFromJson({ version: 1, photos: [], left })?.left).toEqual([LEFT]);
});

test("a photo that cannot be read leaves the others in the list", () => {
  expect(read([PHOTO, { ...PHOTO, endsAt: "soon" }])).toEqual([PHOTO]);
});
