import type { HolderMember, PhotoHolders } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";

import { isHeldHere, isHolderConnected, videoLength, videoSize } from "./video-words";

const ben: HolderMember = { key: "ben", name: "Ben", connected: false };

function inAlbum(others: HolderMember[]): PhotoHolders {
  return {
    kind: "inAlbum",
    here: false,
    previewHere: false,
    others,
    quiet: [],
    unsure: [],
    waiting: [],
    previews: [],
    former: [],
    left: [],
  };
}

describe("videoLength", () => {
  test("reads minutes and seconds, rounded to whole seconds", () => {
    expect(videoLength(42_000)).toBe("0:42");
    expect(videoLength(62_000)).toBe("1:02");
    expect(videoLength(42_400)).toBe("0:42");
    expect(videoLength(42_600)).toBe("0:43");
  });

  test("adds hours from one hour on", () => {
    expect(videoLength(3_723_000)).toBe("1:02:03");
    expect(videoLength(3_600_000)).toBe("1:00:00");
  });

  test("is never shorter than one second", () => {
    expect(videoLength(0)).toBe("0:01");
    expect(videoLength(300)).toBe("0:01");
  });
});

describe("videoSize", () => {
  test("keeps one decimal under 10 megabytes", () => {
    expect(videoSize(3_000_000)).toBe("3.0 MB");
    expect(videoSize(9_450_000)).toBe("9.5 MB");
    expect(videoSize(9_940_000)).toBe("9.9 MB");
  });

  test("rounds to whole megabytes from 9.95 up", () => {
    expect(videoSize(9_960_000)).toBe("10 MB");
    expect(videoSize(12_400_000)).toBe("12 MB");
  });

  test("is never 0 MB", () => {
    expect(videoSize(0)).toBe("0.1 MB");
    expect(videoSize(40_000)).toBe("0.1 MB");
  });

  test("reads as GB with one decimal from 1000 MB on", () => {
    expect(videoSize(999_000_000)).toBe("999 MB");
    expect(videoSize(999_960_000)).toBe("1.0 GB");
    expect(videoSize(1_000_000_000)).toBe("1.0 GB");
    expect(videoSize(1_200_000_000)).toBe("1.2 GB");
    expect(videoSize(1_849_000_000)).toBe("1.8 GB");
  });
});

describe("isHolderConnected", () => {
  test("is true while the holders are not known yet", () => {
    expect(isHolderConnected({})).toBe(true);
  });

  test("is false for a removed phone", () => {
    const holders: PhotoHolders = { kind: "removed", here: false };
    expect(isHolderConnected({ holders })).toBe(false);
  });

  test("is true when any other holder is connected now", () => {
    const carol: HolderMember = { key: "carol", name: "Carol", connected: true };
    expect(isHolderConnected({ holders: inAlbum([ben, carol]) })).toBe(true);
  });

  test("is false as soon as the holder's connection closed", () => {
    const seenJustNow: HolderMember = { ...ben, lastSeenAt: Date.now() };
    expect(isHolderConnected({ holders: inAlbum([seenJustNow]) })).toBe(false);
  });

  test("is false when no other holder is connected", () => {
    expect(isHolderConnected({ holders: inAlbum([ben]) })).toBe(false);
    expect(isHolderConnected({ holders: inAlbum([]) })).toBe(false);
  });
});

describe("isHeldHere", () => {
  test("is true when this phone has the full copy", () => {
    const here: PhotoHolders = { kind: "removed", here: true };
    expect(isHeldHere({ holders: here })).toBe(true);
  });

  test("is true when this phone added the photo", () => {
    expect(isHeldHere({ mine: true, holders: inAlbum([]) })).toBe(true);
  });

  test("is false when neither holds", () => {
    expect(isHeldHere({ holders: inAlbum([]) })).toBe(false);
    expect(isHeldHere({})).toBe(false);
  });
});
