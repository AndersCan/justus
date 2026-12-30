import { describe, expect, test } from "vite-plus/test";
import type { Photo } from "@justus/core";
import { albumCover, coverKeyOf } from "./cover-photo";

type Original = NonNullable<Photo["original"]>;

const ORIGINAL: Original = {
  v: 1,
  format: "jpeg",
  bytes: 2_400_000,
  width: 4032,
  height: 3024,
  hdr: "no",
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

/** A photo with a thumbnail, so its smallPictureUrl is that thumbnail. */
function withThumb(id: string, over: Partial<Photo> = {}): Photo {
  return photo(id, { thumbUrl: `http://127.0.0.1:8080/thumbs/${id}.jpg`, ...over });
}

/** An original with no thumbnail: its smallPictureUrl is undefined. */
function noSmallPicture(id: string, over: Partial<Photo> = {}): Photo {
  return photo(id, { original: ORIGINAL, ...over });
}

describe("coverKeyOf", () => {
  test("<member.key>:<id>, both exactly as they are on the photo", () => {
    const sharedPhoto = photo("Qm7xTe", { member: { key: "k7q2", name: "Sam" } });
    expect(coverKeyOf(sharedPhoto)).toEqual("k7q2:Qm7xTe");
  });

  test("any photo, including one another member added, gives <member.key>:<id>", () => {
    const otherMembersPhoto = photo("Qm7xTe", {
      member: { key: "p3ld0w", name: "Lee" },
      mine: false,
    });
    expect(coverKeyOf(otherMembersPhoto)).toEqual("p3ld0w:Qm7xTe");
  });
});

describe("albumCover", () => {
  test("A photo without a smallPictureUrl never wins", () => {
    const a = noSmallPicture("a");
    const b = withThumb("b");
    expect(albumCover([a, b])).toEqual({
      photo: b,
      pictureUrl: "http://127.0.0.1:8080/thumbs/b.jpg",
    });
  });

  test("A photo with isOnCard but without a smallPictureUrl never wins", () => {
    const a = noSmallPicture("a", { isOnCard: true });
    const b = withThumb("b");
    expect(albumCover([a, b])).toEqual({
      photo: b,
      pictureUrl: "http://127.0.0.1:8080/thumbs/b.jpg",
    });
  });

  test("The first photo with isOnCard wins, wherever it stands", () => {
    const a = withThumb("a");
    const b = withThumb("b", { isOnCard: true });
    const c = withThumb("c", { isOnCard: true });
    expect(albumCover([a, b, c])).toEqual({
      photo: b,
      pictureUrl: "http://127.0.0.1:8080/thumbs/b.jpg",
    });
  });

  test("The first photo with isOnCard wins, wherever it stands, when it is the last photo", () => {
    const a = withThumb("a");
    const b = withThumb("b");
    const c = withThumb("c", { isOnCard: true });
    expect(albumCover([a, b, c])).toEqual({
      photo: c,
      pictureUrl: "http://127.0.0.1:8080/thumbs/c.jpg",
    });
  });

  test("None has isOnCard: the first photo that has a smallPictureUrl", () => {
    const a = noSmallPicture("a");
    const b = withThumb("b");
    const c = withThumb("c");
    expect(albumCover([a, b, c])).toEqual({
      photo: b,
      pictureUrl: "http://127.0.0.1:8080/thumbs/b.jpg",
    });
  });

  test("No photo has a smallPictureUrl gives undefined", () => {
    const a = noSmallPicture("a");
    const b = noSmallPicture("b", { isOnCard: true });
    expect(albumCover([a, b])).toEqual(undefined);
  });

  test("photos is empty gives undefined", () => {
    expect(albumCover([])).toEqual(undefined);
  });

  test("pictureUrl is that photo's smallPictureUrl", () => {
    const a = withThumb("a", { thumbUrl: "http://127.0.0.1:8080/thumbs/a-small.jpg" });
    expect(albumCover([a])).toEqual({
      photo: a,
      pictureUrl: "http://127.0.0.1:8080/thumbs/a-small.jpg",
    });
  });

  test("photo is the same object as in photos", () => {
    const a = withThumb("a");
    const b = withThumb("b", { isOnCard: true });
    expect(albumCover([a, b])?.photo).toBe(b);
  });

  test("photos is not changed", () => {
    const a = noSmallPicture("a", { isOnCard: true });
    const b = withThumb("b");
    const photos = [a, b];
    const before = structuredClone(photos);
    albumCover(photos);
    expect(photos).toEqual(before);
  });

  /**
   * UNDECIDED: whether a smallPictureUrl of "" (empty thumbUrl) counts as having one; the contract says
   * "without a smallPictureUrl" but does not say whether an empty string is one.
   */
});
