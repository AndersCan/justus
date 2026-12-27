import type { AlbumKind } from "@justus/core";
import { expect, it } from "vite-plus/test";
import type { DerivedPhoto } from "../gallery-order.ts";
import { showPhotos } from "./shown-originals.ts";

const entry: DerivedPhoto = {
  driveKey: "aa",
  id: "copy",
  ext: ".jpg",
  name: "beach.jpg",
  mime: "image/jpeg",
  size: 900,
  addedAt: 1,
  memberName: "Ada",
};
const heic: DerivedPhoto = {
  ...entry,
  id: "heic",
  original: { v: 1, format: "heic", bytes: 900, hdr: "unknown" },
};
const video: DerivedPhoto = {
  ...entry,
  id: "video",
  mime: "video/mp4",
  video: { codec: "avc1", durationMs: 1_000, width: 640, height: 360, quality: "default" },
};

function shownIn(kind: AlbumKind): DerivedPhoto[] {
  return showPhotos([heic, entry, video], { kind });
}

it("shows only photos with an original record in an Originals album, each under the type of its file", () => {
  expect(shownIn("originals")).toEqual([{ ...heic, mime: "image/heic" }, video]);
});

it("shows every photo of an album of smaller copies, and none as an original", () => {
  expect(shownIn("copies")).toEqual([{ ...entry, id: "heic" }, entry, video]);
});

it("leaves nothing out while the kind of the album is not known", () => {
  expect(shownIn("unread")).toEqual([{ ...heic, mime: "image/heic" }, entry, video]);
});
