import { BIG_VIDEO_BYTES, type KeepAllSetting } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { mayFetchUnasked } from "./fetch-unasked";

interface Case {
  isOnMobileData?: boolean;
  size?: number;
  folderId?: string;
}

/** Asks about a video of the album "trip", on mobile data unless told otherwise. */
function mayFetch(keepAll?: KeepAllSetting, video: Case = {}): boolean {
  const { isOnMobileData = true, size = 12_000_000, folderId = "trip" } = video;
  const albums = [{ id: "home" }, { id: "trip", keepAll }];
  return mayFetchUnasked({ size, folderId }, { isOnMobileData, albums });
}

describe("fetching a video on opening", () => {
  test("off mobile data it may, whatever the album keeps and however big it is", () => {
    const size = BIG_VIDEO_BYTES + 1;
    const settings: (KeepAllSetting | undefined)[] = [
      undefined,
      { mobileData: false, skipsBigVideos: true },
      { mobileData: true },
    ];
    const answers = settings.map((keepAll) => mayFetch(keepAll, { isOnMobileData: false, size }));
    expect(answers).toEqual([true, true, true]);
  });

  test("on mobile data it may only when its own album allows mobile data", () => {
    const allowed = { mobileData: true };
    expect({
      off: mayFetch(),
      wifiOnly: mayFetch({ mobileData: false }),
      allowed: mayFetch(allowed),
      otherAlbum: mayFetch(allowed, { folderId: "home" }),
      unknownAlbum: mayFetch(allowed, { folderId: "gone" }),
    }).toEqual({
      off: false,
      wifiOnly: false,
      allowed: true,
      otherAlbum: false,
      unknownAlbum: false,
    });
  });

  test("on mobile data a video over the big size waits when the album leaves big ones out", () => {
    const withoutBig: KeepAllSetting = { mobileData: true, skipsBigVideos: true };
    expect({
      atLimit: mayFetch(withoutBig, { size: BIG_VIDEO_BYTES }),
      over: mayFetch(withoutBig, { size: BIG_VIDEO_BYTES + 1 }),
      overButAll: mayFetch({ mobileData: true }, { size: BIG_VIDEO_BYTES + 1 }),
    }).toEqual({ atLimit: true, over: false, overButAll: true });
  });
});
