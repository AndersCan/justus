import {
  BIG_VIDEO_BYTES,
  type DownloadProgress,
  type DownloadSpeed,
  type HolderMember,
  type Photo,
  type PhotoHolders,
} from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { downloadCard, type DownloadCardOptions, percentOf, sizeSoFar } from "./download-card";

function member(key: string): HolderMember {
  return { key, name: key, connected: true };
}

function away(key: string): HolderMember {
  return { key, name: key, connected: false };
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

function withVideo(): Pick<Photo, "video"> {
  return {
    video: { codec: "h264", quality: "default", durationMs: 1000, width: 1280, height: 720 },
  };
}

/** A photo this phone lacks, whose one other holder is connected. */
function photo(id: string, over: Partial<Photo> = {}): Photo {
  return {
    id,
    url: "u",
    name: id,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: member("Ada"),
    holders: inAlbum({}),
    ...over,
  };
}

/** A photo this phone has in full. */
function held(id: string, over: Partial<Photo> = {}): Photo {
  return photo(id, { holders: inAlbum({ here: true }), ...over });
}

function options(over: Partial<DownloadCardOptions> = {}): DownloadCardOptions {
  return {
    albumId: "f1",
    keepAll: { mobileData: false },
    progress: undefined,
    speed: undefined,
    isConnecting: false,
    isAlone: false,
    friends: {},
    ...over,
  };
}

function progress(over: Partial<DownloadProgress>): DownloadProgress {
  return { folderId: "f1", photoId: "p1", bytesHere: 0, bytes: 100, next: [], ...over };
}

function speed(over: Partial<DownloadSpeed>): DownloadSpeed {
  return { folderId: "f1", bytesPerSecond: 12_000_000, isDone: false, ...over };
}

describe("downloadCard", () => {
  it("is undefined without keepAll or without photos", () => {
    expect(downloadCard([photo("a")], options({ keepAll: undefined }))).toBeUndefined();
    expect(downloadCard([], options())).toBeUndefined();
  });

  it("is saved with nothing left when everything is here, counting photos and videos", () => {
    const photos = [held("a"), held("v", withVideo())];
    expect(downloadCard(photos, options())).toEqual({
      kind: "saved",
      saved: { here: 2, total: 2 },
      left: 0,
    });
  });

  it("gives a video that comes now its percent, bytes and what is next, skipping held and unknown", () => {
    const photos = [photo("v", withVideo()), photo("n1"), held("h")];
    const card = downloadCard(
      photos,
      options({
        progress: progress({ photoId: "v", bytesHere: 50, bytes: 200, next: ["n1", "h", "ghost"] }),
      }),
    );
    expect(card).toEqual({
      kind: "video",
      photo: photos[0],
      percent: 25,
      bytesHere: 50,
      bytes: 200,
      next: [photos[1]],
      left: 2,
    });
  });

  it("counts only photos without a video for a photo that comes now", () => {
    const photos = [photo("p1"), held("p2"), held("v1", withVideo()), photo("v2", withVideo())];
    const card = downloadCard(
      photos,
      options({ progress: progress({ photoId: "p1", bytesHere: 1, bytes: 2 }) }),
    );
    expect(card).toEqual({
      kind: "photos",
      photo: photos[0],
      percent: 50,
      saved: { here: 1, total: 2 },
      next: [],
      left: 2,
    });
  });

  it("gives megabytes only from this album's speed while it is not done", () => {
    const photos = [photo("p1")];
    function progressed(over: Partial<DownloadSpeed>) {
      return downloadCard(photos, options({ progress: progress({}), speed: speed(over) }));
    }
    expect(progressed({})).toMatchObject({ megabytes: "12" });
    expect(progressed({ folderId: "f2" })).not.toHaveProperty("megabytes");
    expect(progressed({ isDone: true })).not.toHaveProperty("megabytes");
  });

  it("is undefined while a lacking photo's holders are not known or not in the album", () => {
    const { holders: _unknown, ...bare } = photo("a");
    const removed = photo("r", { holders: { kind: "removed", here: false } });
    expect(downloadCard([bare], options())).toBeUndefined();
    expect(downloadCard([held("h"), removed], options())).toBeUndefined();
  });

  it("is waiting for wifi or no space when the copy is paused", () => {
    const photos = [photo("p1")];
    expect(
      downloadCard(photos, options({ keepAll: { mobileData: true, paused: "mobileData" } })),
    ).toEqual({ kind: "waitingForWifi", left: 1, bytes: 1 });
    expect(
      downloadCard(photos, options({ keepAll: { mobileData: false, paused: "noSpace" } })),
    ).toEqual({ kind: "noSpace", left: 1 });
  });

  it("is nobodyConnected when no lacking photo has a connected holder who can have one", () => {
    const photos = [held("h"), photo("p", { holders: inAlbum({ others: [away("Ben")] }) })];
    const saved = { here: 1, total: 2 };
    expect(downloadCard(photos, options({ isAlone: true }))).toEqual({
      kind: "nobodyConnected",
      left: 1,
      isAlone: true,
      saved,
      askName: "Ben",
    });
    expect(downloadCard(photos, options({ isConnecting: true }))).toEqual({
      kind: "saved",
      saved,
      left: 1,
    });
  });

  it("is saved with what is here of all otherwise, with photos left", () => {
    const withConnected = [held("h"), photo("p")];
    const withNobodyToAsk = [held("h"), photo("p", { holders: inAlbum({ others: [] }) })];
    expect(downloadCard(withConnected, options())).toEqual({
      kind: "saved",
      saved: { here: 1, total: 2 },
      left: 1,
    });
    expect(downloadCard(withNobodyToAsk, options())).toEqual({
      kind: "saved",
      saved: { here: 1, total: 2 },
      left: 1,
    });
  });

  it("names who to ask only when one person alone has the rest, by the name you gave them", () => {
    const ben = { ...away("Ben"), identity: "i-ben" };
    const alsoBen = { ...ben, key: "ben-tablet" };
    const ofBen = [photo("a", { holders: inAlbum({ others: [ben, alsoBen] }) })];
    const ofBoth = [...ofBen, photo("b", { holders: inAlbum({ others: [away("Cleo")] }) })];
    const friends = { "i-ben": "Benny" };
    expect(downloadCard(ofBen, options({ friends }))).toMatchObject({ askName: "Benny" });
    expect(downloadCard(ofBoth, options({ friends }))).not.toHaveProperty("askName");
  });

  it("says how much the rest takes while it waits for WiFi", () => {
    const keepAll = { mobileData: false, paused: "mobileData" } as const;
    const photos = [held("h", { size: 9 }), photo("a", { size: 20 }), photo("b", { size: 3 })];
    expect(downloadCard(photos, options({ keepAll }))).toMatchObject({ left: 2, bytes: 23 });
  });

  it("waits for WiFi at once, while the last push says that a file comes", () => {
    const keepAll = { mobileData: false, paused: "mobileData" } as const;
    const card = downloadCard([photo("p1")], options({ keepAll, progress: progress({}) }));
    expect(card).toEqual({ kind: "waitingForWifi", left: 1, bytes: 1 });
  });

  it("does not count an original that was cleared here: it comes only when it is opened", () => {
    const photos = [
      held("a"),
      photo("b", { originalState: "cleared" }),
      photo("c", { originalState: "cannotShow" }),
    ];
    const saved = { here: 1, total: 1 };
    expect(downloadCard(photos, options())).toEqual({ kind: "saved", saved, left: 0 });
  });

  it("names nobody connected also when who has it was not seen for days", () => {
    const [quiet] = [{ ...member("Ben"), connected: false, lastSeenAt: 1 }];
    const photos = [photo("a", { holders: inAlbum({ others: [], quiet: [quiet] }) })];
    const saved = { here: 0, total: 1 };
    expect(downloadCard(photos, options({ isAlone: true }))).toEqual({
      kind: "nobodyConnected",
      left: 1,
      isAlone: true,
      saved,
      askName: "Ben",
    });
  });

  it("counts a big video that progress names, though the setting leaves it out", () => {
    const keepAll = { mobileData: false, skipsBigVideos: true } as const;
    const photos = [held("h"), photo("v", { ...withVideo(), size: BIG_VIDEO_BYTES + 1 })];
    const card = downloadCard(
      photos,
      options({ keepAll, progress: progress({ photoId: "v", bytesHere: 0, bytes: 200 }) }),
    );
    expect(card).toMatchObject({ kind: "video", left: 1, bytes: 200, bytesHere: 0 });
  });

  it("says out of space when a big video that was put first does not fit, and nothing else is left", () => {
    const keepAll = { mobileData: false, skipsBigVideos: true, paused: "noSpace" } as const;
    const photos = [held("h"), photo("v", { ...withVideo(), size: BIG_VIDEO_BYTES + 1 })];
    expect(downloadCard(photos, options({ keepAll }))).toEqual({ kind: "noSpace", left: 0 });
  });

  it("waits for WiFi, with nothing else left, for a big video that was put first", () => {
    const keepAll = { mobileData: false, skipsBigVideos: true, paused: "mobileData" } as const;
    const photos = [held("h"), photo("v", { ...withVideo(), size: BIG_VIDEO_BYTES + 1 })];
    const card = downloadCard(photos, options({ keepAll, progress: progress({ photoId: "v" }) }));
    expect(card).toEqual({ kind: "waitingForWifi", left: 0, bytes: 0 });
  });

  it("does not change for a named video that is held here already", () => {
    const keepAll = { mobileData: false, skipsBigVideos: true } as const;
    const photos = [photo("p"), held("v", { ...withVideo(), size: BIG_VIDEO_BYTES + 1 })];
    const card = downloadCard(photos, options({ keepAll, progress: progress({ photoId: "v" }) }));
    expect(card).toMatchObject({ kind: "video", left: 1 });
  });
});

describe("percentOf", () => {
  it("is 0 when the total is 0 or less", () => {
    expect(percentOf(5, 0)).toBe(0);
    expect(percentOf(1, -3)).toBe(0);
  });

  it("is the whole percent, rounded down", () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(2, 3)).toBe(66);
    expect(percentOf(1, 4)).toBe(25);
  });

  it("is 100 only when all is here", () => {
    expect(percentOf(3, 3)).toBe(100);
    expect(percentOf(5, 3)).toBe(100);
    expect(percentOf(199, 200)).toBe(99);
  });
});

describe("sizeSoFar", () => {
  it("ends on the size of the whole, also where that is rounded up", () => {
    expect(sizeSoFar(190_600_000, 190_600_000)).toBe("191 of 191 MB");
    expect(sizeSoFar(500_000_000, 999_600_000)).toBe("0.5 of 1.0 GB");
  });

  it("gives the amount in megabytes with one decimal under 9.95 MB", () => {
    expect(sizeSoFar(1_200_000, 9_000_000)).toBe("1.2 of 9.0 MB");
  });

  it("gives the amount in whole megabytes, rounded down, under 1000 MB", () => {
    expect(sizeSoFar(118_900_000, 190_000_000)).toBe("118 of 190 MB");
  });

  it("gives the amount in gigabytes with one decimal, rounded down, from 1000 MB", () => {
    expect(sizeSoFar(1_249_000_000, 2_000_000_000)).toBe("1.2 of 2.0 GB");
  });

  it("counts an amount above the size as the size", () => {
    expect(sizeSoFar(300_000_000, 190_000_000)).toBe("190 of 190 MB");
  });
});
