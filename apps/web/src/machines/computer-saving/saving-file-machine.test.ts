import type { DownloadProgress } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";

import {
  type SavingFileContext,
  savingSpeed,
  SILENCE_MS,
  withFile,
  withSpeed,
} from "./saving-file-machine";

const ALBUM = "album-a";
const OTHER = "album-b";

function progressOf(folderId: string): DownloadProgress {
  return { folderId, photoId: "photo-1", bytesHere: 10, bytes: 100, next: [] };
}

describe("withFile", () => {
  test("shows a file when none shows, heard of now", () => {
    const context: SavingFileContext = { speeds: {} };
    expect(withFile(context, { progress: progressOf(ALBUM), now: 1_000 })).toEqual({
      speeds: {},
      file: { ...progressOf(ALBUM), at: 1_000 },
    });
  });

  test("replaces the shown file of the same album, heard of now", () => {
    const context: SavingFileContext = {
      speeds: {},
      file: { ...progressOf(ALBUM), at: 1_000 },
    };
    const next = { ...progressOf(ALBUM), photoId: "photo-2" };
    expect(withFile(context, { progress: next, now: 2_000 })).toEqual({
      speeds: {},
      file: { ...next, at: 2_000 },
    });
  });

  test("keeps the shown file of another album heard of less than the silence ago", () => {
    const context: SavingFileContext = {
      speeds: {},
      file: { ...progressOf(ALBUM), at: 1_000 },
    };
    expect(withFile(context, { progress: progressOf(OTHER), now: 1_000 + SILENCE_MS - 1 })).toEqual(
      {
        speeds: {},
        file: { ...progressOf(ALBUM), at: 1_000 },
      },
    );
  });

  test("takes the place of the shown file of another album heard of the silence ago or longer", () => {
    const context: SavingFileContext = {
      speeds: {},
      file: { ...progressOf(ALBUM), at: 1_000 },
    };
    expect(withFile(context, { progress: progressOf(OTHER), now: 1_000 + SILENCE_MS })).toEqual({
      speeds: {},
      file: { ...progressOf(OTHER), at: 1_000 + SILENCE_MS },
    });
  });

  test("leaves the speeds unchanged", () => {
    const speeds = { [OTHER]: { bytesPerSecond: 7, at: 900 } };
    const context: SavingFileContext = { speeds };
    expect(withFile(context, { progress: progressOf(ALBUM), now: 1_000 })).toEqual({
      speeds,
      file: { ...progressOf(ALBUM), at: 1_000 },
    });
  });
});

describe("withSpeed", () => {
  test("drops a speed heard of the silence ago or longer, and keeps a fresher one", () => {
    const context: SavingFileContext = {
      speeds: {
        [ALBUM]: { bytesPerSecond: 5, at: 1_000 },
        [OTHER]: { bytesPerSecond: 9, at: 1_000 + SILENCE_MS - 1 },
      },
    };
    expect(
      withSpeed(context, {
        speed: { folderId: "album-c", bytesPerSecond: 3, isDone: false },
        now: 1_000 + SILENCE_MS,
      }),
    ).toEqual({
      speeds: {
        [OTHER]: { bytesPerSecond: 9, at: 1_000 + SILENCE_MS - 1 },
        "album-c": { bytesPerSecond: 3, at: 1_000 + SILENCE_MS },
      },
    });
  });

  test("on done, drops the speed of that album and the file of that album", () => {
    const context: SavingFileContext = {
      speeds: { [ALBUM]: { bytesPerSecond: 5, at: 1_000 } },
      file: { ...progressOf(ALBUM), at: 1_000 },
    };
    expect(
      withSpeed(context, {
        speed: { folderId: ALBUM, bytesPerSecond: 4, isDone: true },
        now: 1_001,
      }),
    ).toEqual({
      speeds: {},
      file: undefined,
    });
  });

  test("on done, keeps the file of another album", () => {
    const context: SavingFileContext = {
      speeds: { [ALBUM]: { bytesPerSecond: 5, at: 1_000 } },
      file: { ...progressOf(OTHER), at: 1_000 },
    };
    expect(
      withSpeed(context, {
        speed: { folderId: ALBUM, bytesPerSecond: 4, isDone: true },
        now: 1_001,
      }),
    ).toEqual({
      speeds: {},
      file: { ...progressOf(OTHER), at: 1_000 },
    });
  });

  test("otherwise, the speed of that album is the new one, heard of now", () => {
    const context: SavingFileContext = {
      speeds: { [ALBUM]: { bytesPerSecond: 5, at: 1_000 } },
    };
    expect(
      withSpeed(context, {
        speed: { folderId: ALBUM, bytesPerSecond: 8, isDone: false },
        now: 1_500,
      }),
    ).toEqual({
      speeds: { [ALBUM]: { bytesPerSecond: 8, at: 1_500 } },
    });
  });
});

describe("savingSpeed", () => {
  test("is undefined without any speed", () => {
    expect(savingSpeed({ speeds: {} })).toBeUndefined();
  });

  test("adds up the speeds of all albums", () => {
    const context: SavingFileContext = {
      speeds: {
        [ALBUM]: { bytesPerSecond: 5, at: 1_000 },
        [OTHER]: { bytesPerSecond: 7, at: 900 },
      },
    };
    expect(savingSpeed(context)).toBe(12);
  });
});
