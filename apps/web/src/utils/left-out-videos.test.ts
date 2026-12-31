import { BIG_VIDEO_BYTES, type HolderMember, type Photo, type PhotoHolders } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { leftOutVideos } from "./left-out-videos";

const skips = { mobileData: false, skipsBigVideos: true } as const;

function member(key: string): HolderMember {
  return { key, name: key, connected: true };
}

function inAlbum(over: Partial<Extract<PhotoHolders, { kind: "inAlbum" }>>): PhotoHolders {
  return {
    kind: "inAlbum",
    here: false,
    previewHere: false,
    others: [member("Ben")],
    quiet: [],
    unsure: [],
    waiting: [],
    previews: [],
    former: [],
    left: [],
    ...over,
  };
}

/** A big video this phone lacks. */
function bigVideo(id: string, over: Partial<Photo> = {}): Photo {
  return {
    id,
    url: "u",
    name: id,
    mime: "video/mp4",
    size: BIG_VIDEO_BYTES + 1,
    addedAt: 0,
    member: member("Ada"),
    holders: inAlbum({}),
    video: { codec: "h264", quality: "default", durationMs: 1000, width: 1280, height: 720 },
    ...over,
  };
}

/** A photo this phone has in full. */
function held(id: string): Photo {
  return {
    id,
    url: "u",
    name: id,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: member("Ada"),
    holders: inAlbum({ here: true }),
  };
}

describe("leftOutVideos", () => {
  it("is undefined without keepAll or without skipsBigVideos", () => {
    const photos = [bigVideo("v")];
    expect(leftOutVideos(photos, { keepAll: undefined })).toBeUndefined();
    expect(leftOutVideos(photos, { keepAll: { mobileData: false } })).toBeUndefined();
  });

  it("counts the big videos this phone lacks, and their bytes together", () => {
    const photos = [
      bigVideo("a", { size: 1_000_000_000 }),
      bigVideo("b", { size: 800_000_000 }),
      held("p"),
    ];
    expect(leftOutVideos(photos, { keepAll: skips })).toEqual({ count: 2, bytes: 1_800_000_000 });
  });

  it("leaves out videos up to the limit and photos of any size", () => {
    const photos = [
      bigVideo("atLimit", { size: BIG_VIDEO_BYTES }),
      bigVideo("bigPhoto", { video: undefined, size: BIG_VIDEO_BYTES + 1 }),
    ];
    expect(leftOutVideos(photos, { keepAll: skips })).toBeUndefined();
  });

  it("does not count a big video this phone holds", () => {
    const photos = [bigVideo("held", { holders: inAlbum({ here: true }) })];
    expect(leftOutVideos(photos, { keepAll: skips })).toBeUndefined();
  });

  it("counts only the videos whose holders are known to be in the album", () => {
    const photos = [
      bigVideo("known"),
      bigVideo("unknown", { holders: undefined }),
      bigVideo("removed", { holders: { kind: "removed", here: false } }),
    ];
    expect(leftOutVideos(photos, { keepAll: skips })).toEqual({
      count: 1,
      bytes: BIG_VIDEO_BYTES + 1,
    });
  });

  it("does not count one that comes now", () => {
    const photos = [bigVideo("coming"), bigVideo("other", { size: 200_000_000 })];
    const progress = { folderId: "f1", photoId: "coming", bytesHere: 1, bytes: 9, next: [] };
    const other = { count: 1, bytes: 200_000_000 };
    expect(leftOutVideos(photos, { keepAll: skips, progress })).toEqual(other);
  });

  it("does not count an original that was cleared here", () => {
    const photos = [bigVideo("cleared", { originalState: "cleared" })];
    expect(leftOutVideos(photos, { keepAll: skips })).toBeUndefined();
  });
});
