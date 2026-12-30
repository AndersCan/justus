import { describe, expect, test } from "vite-plus/test";
import { FOR_GRID } from "@justus/core";
import type { Photo } from "@justus/core";
import { smallPictureUrl } from "./cover-photo";

const ORIGINAL: NonNullable<Photo["original"]> = {
  v: 1,
  format: "jpeg",
  bytes: 2_400_000,
  width: 4032,
  height: 3024,
  hdr: "no",
};

const VIDEO: NonNullable<Photo["video"]> = {
  codec: "h264",
  durationMs: 12_000,
  width: 1280,
  height: 720,
  quality: "default",
};

function photo(id: string, over: Partial<Photo> = {}): Photo {
  return {
    id,
    url: `http://127.0.0.1:8080/photos/${id}.jpg`,
    name: `${id}.jpg`,
    mime: "image/jpeg",
    size: 2_400_000,
    addedAt: 1_767_000_000_000,
    member: { key: "k7q2", name: "Sam" },
    ...over,
  };
}

describe("smallPictureUrl", () => {
  test("a small picture is its thumbUrl", () => {
    const thumbPhoto = photo("a", { thumbUrl: "http://127.0.0.1:8080/thumbs/a.jpg", mine: true });
    expect(smallPictureUrl(thumbPhoto)).toEqual("http://127.0.0.1:8080/thumbs/a.jpg");
  });

  test("an original without a thumbUrl has no small picture", () => {
    const originalPhoto = photo("a", { original: ORIGINAL, mine: true });
    expect(smallPictureUrl(originalPhoto)).toEqual(undefined);
  });

  test("a video without a thumbUrl has no small picture", () => {
    const videoPhoto = photo("a", { video: VIDEO, mine: true });
    expect(smallPictureUrl(videoPhoto)).toEqual(undefined);
  });

  test("your own photo without a thumbUrl is its url", () => {
    const ownPhoto = photo("a", { mine: true });
    expect(smallPictureUrl(ownPhoto)).toEqual("http://127.0.0.1:8080/photos/a.jpg");
  });

  test("somebody else's photo without a thumbUrl is its url with FOR_GRID", () => {
    const otherPhoto = photo("a", { mine: false });
    expect(smallPictureUrl(otherPhoto)).toEqual(`http://127.0.0.1:8080/photos/a.jpg${FOR_GRID}`);
  });
});
