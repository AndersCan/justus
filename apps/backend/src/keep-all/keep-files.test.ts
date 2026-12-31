import { Readable } from "node:stream";
import type { InAlbumHolders } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import type { RangeRead, ReadRangeOptions } from "../ports/drive-store";
import {
  countToKeep,
  type FileToKeep,
  filesToKeep,
  type KeepablePhoto,
  keepFiles,
  type KeepFilesOptions,
  PIECE_BYTES,
  readToOf,
} from "./keep-files";
import { createKeepProgress, PROGRESS_EVERY_MS } from "./keep-progress";

const MB = 1024 * 1024;

function heldBy(...keys: string[]): InAlbumHolders {
  return {
    kind: "inAlbum",
    here: false,
    previewHere: true,
    others: keys.map((key) => ({ key, name: key, connected: true })),
    quiet: [],
    unsure: [],
    waiting: [],
    previews: [],
    former: [],
    left: [],
  };
}

function photo(id: string, over: Partial<KeepablePhoto> = {}): KeepablePhoto {
  return {
    id,
    path: `/photos/${id}.jpg`,
    driveKey: "ada",
    size: 1,
    addedAt: 1,
    isVideo: false,
    holders: heldBy("ada"),
    ...over,
  };
}

describe("which files to fetch", () => {
  const connected = (key: string) => key === "ada";
  const idsOf = (photos: KeepablePhoto[]) =>
    filesToKeep(photos, { connected }).map((file) => file.id);

  test("only what is not here and a connected phone has", () => {
    const here = { ...heldBy("ada"), here: true };
    expect(
      idsOf([
        photo("lacking"),
        photo("here", { holders: here }),
        photo("unknown", { holders: undefined }),
        photo("removed", { holders: { kind: "removed", here: false } }),
        photo("away", { driveKey: "ben", holders: heldBy("ben") }),
        photo("other-has-it", { driveKey: "ben", holders: heldBy("ben", "ada") }),
      ]),
    ).toEqual(["lacking", "other-has-it"]);
  });

  test("the photos of a lost phone come last, when a computer of its person is connected", () => {
    const lost = photo("lost", { driveKey: "ben", holders: heldBy("ben"), addedAt: 2 });
    const isWithComputer = (key: string) => key === "ben";
    const files = filesToKeep([lost, photo("sure")], { connected, isWithComputer });
    expect(files.map(({ id }) => id)).toEqual(["sure", "lost"]);
  });

  test("a video over 100 MB is left out only when asked; a big photo never", () => {
    const photos = [
      photo("big-photo", { size: 200_000_000 }),
      photo("at-limit", { isVideo: true, size: 100_000_000, addedAt: 2 }),
      photo("big-video", { isVideo: true, size: 100_000_001, addedAt: 1 }),
    ];
    function idsWith(skipsBigVideos: boolean) {
      return filesToKeep(photos, { connected: () => true, skipsBigVideos }).map((file) => file.id);
    }
    expect(idsWith(true)).toEqual(["big-photo", "at-limit"]);
    expect(idsWith(false)).toEqual(["big-photo", "at-limit", "big-video"]);
  });

  test("a photo this phone cleared or refused is left out", () => {
    const photos = [photo("cleared"), photo("beach")];
    const files = filesToKeep(photos, { connected, isUnwanted: ({ id }) => id === "cleared" });
    expect(files.map((file) => file.id)).toEqual(["beach"]);
  });

  test("an original is not fetched from an adder who does not have it any more", () => {
    const photos = [
      photo("no-note", { isOriginal: true, holders: heldBy() }),
      photo("noted", { isOriginal: true }),
      photo("copy", { holders: heldBy() }),
    ];
    expect(idsOf(photos)).toEqual(["copy", "noted"]);
  });

  test("photos before videos, newest first, then by id", () => {
    expect(
      idsOf([
        photo("new-video", { isVideo: true, addedAt: 9 }),
        photo("old", { addedAt: 1 }),
        photo("b", { addedAt: 5 }),
        photo("a", { addedAt: 5 }),
        photo("old-video", { isVideo: true, addedAt: 2 }),
      ]),
    ).toEqual(["a", "b", "old", "new-video", "old-video"]);
  });

  test("with videos first, videos come before photos, each newest first", () => {
    const photos = [
      photo("old"),
      photo("new", { addedAt: 5 }),
      photo("new-video", { isVideo: true, addedAt: 9 }),
      photo("old-video", { isVideo: true, addedAt: 2 }),
    ];
    expect(filesToKeep(photos, { connected, videosFirst: true }).map(({ id }) => id)).toEqual([
      "new-video",
      "old-video",
      "new",
      "old",
    ]);
  });

  test("each file says whether it is a video", () => {
    const files = filesToKeep([photo("still"), photo("clip", { isVideo: true })], { connected });
    expect(files.map(({ id, isVideo }) => [id, isVideo])).toEqual([
      ["still", false],
      ["clip", true],
    ]);
  });

  test("ids in first come first, in its order, and a big video in it is not left out", () => {
    const photos = [
      photo("a", { addedAt: 9 }),
      photo("b"),
      photo("big", { isVideo: true, size: 100_000_001 }),
    ];
    const options = { connected: () => true, skipsBigVideos: true };
    expect(
      filesToKeep(photos, { ...options, first: ["big", "b", "missing"] }).map(({ id }) => id),
    ).toEqual(["big", "b", "a"]);
    expect(filesToKeep(photos, { ...options, first: [] }).map(({ id }) => id)).toEqual(["a", "b"]);
  });
});

type Answer = "missing" | "timedOut" | "breaks" | { size: number; notWhole?: true; isVideo?: true };

/** Phones as one drive that answers by path, and a record of what was asked. */
function setup(files: Record<string, Answer>, over: Partial<KeepFilesOptions> = {}) {
  const reads: string[] = [];
  const landed: string[] = [];
  const logged: string[] = [];
  const streams: Readable[] = [];

  function open(size: number, options: { range: ReadRangeOptions; breaks: boolean }): RangeRead {
    const { start, end } = options.range;
    const length = Math.min(end + 1, size) - start;
    const stream = Readable.from(
      (function* () {
        yield new Uint8Array(length);
        if (options.breaks) throw new Error("lost the phone");
      })(),
    );
    streams.push(stream);
    return { kind: "open", size, metadata: {}, stream, start, end: start + length - 1 };
  }

  const options: KeepFilesOptions = {
    driveOf: () => ({
      async readRange(path, range) {
        const id = path.slice("/photos/".length);
        reads.push(`${id}@${range.start / MB}`);
        const answer = files[id] ?? "missing";
        if (answer === "missing" || answer === "timedOut") return { kind: answer };
        if (answer === "breaks") return open(MB, { range, breaks: true });
        if (range.start >= answer.size) return { kind: "outside", size: answer.size, metadata: {} };
        return open(answer.size, { range, breaks: false });
      },
      async has(path) {
        const answer = files[path.slice("/photos/".length)];
        return typeof answer === "object" && answer.notWhole === undefined;
      },
    }),
    whyStop: () => undefined,
    whyNotFetch: async () => undefined,
    landed: async (id) => void landed.push(id),
    log: (event) => void logged.push(event),
    ...over,
  };
  function file(id: string): FileToKeep {
    const answer = files[id];
    const size = typeof answer === "object" ? answer.size : 1;
    const isVideo = typeof answer === "object" && answer.isVideo === true;
    return { id, path: `/photos/${id}`, driveKey: "ada", size, isVideo };
  }
  const run = (...ids: string[]) => keepFiles(ids.map(file), options);
  /** Whether each stream was ended by its reader before its end. */
  function cut() {
    return streams.map((stream) => stream.destroyed && !stream.readableEnded);
  }
  return { run, reads, landed, logged, cut };
}

describe("what a computer lacks", () => {
  function isUnwanted(file: Pick<KeepablePhoto, "id">): boolean {
    return file.id === "cleared";
  }

  test("each photo that is not here, without the ones it does not keep", () => {
    const here = photo("here", { holders: { ...heldBy("ada"), here: true } });
    const files = [here, photo("new"), photo("cleared")];
    expect(countToKeep(files, { isUnwanted })).toEqual({
      toKeep: 2,
      notKept: 1,
      lacking: [photo("new")],
    });
  });

  test("also in an album that its person was taken out of", () => {
    const missing = photo("missing", { holders: { kind: "removed", here: false } });
    const here = photo("here", { holders: { kind: "removed", here: true } });
    expect(countToKeep([missing, here], { isUnwanted }).lacking).toEqual([missing]);
  });
});

describe("fetching the files", () => {
  test("reads a large file in pieces and tells when it is here", async () => {
    const { run, reads, landed } = setup({ party: { size: 9 * MB } });
    expect(await run("party")).toEqual({ kept: 1, gaveUp: 0 });
    expect(reads).toEqual(["party@0", "party@4", "party@8"]);
    expect(landed).toEqual(["party"]);
  });

  test("tells how far a video that began earlier is, up to all of it, and then the next file", async () => {
    let now = 0;
    const pushed: [id: string, megabytes: number, next: string[]][] = [];
    // 5 MB came in an earlier run.
    const here = new Map([["party", 5]]);
    const progress = createKeepProgress({
      now: () => now,
      schedule: () => () => undefined,
      onProgress: ({ photoId, bytesHere, next }) => pushed.push([photoId, bytesHere / MB, next]),
    });
    const { run } = setup(
      { party: { size: 9 * MB }, beach: { size: MB }, lake: { size: MB } },
      {
        async whyNotFetch(file, { isRunning }) {
          const before = here.get(file.id) ?? 0;
          here.set(file.id, isRunning ? Math.min(9, before + 2) : Math.max(1, before));
          now += PROGRESS_EVERY_MS;
          await new Promise((resolve) => setTimeout(resolve, 0));
          return undefined;
        },
        onRead: ({ id, size }, next) =>
          progress.read({
            folderId: "trip",
            photoId: id,
            bytes: size,
            next,
            bytesHere: async () => (here.get(id) ?? 0) * MB,
          }),
      },
    );
    await run("party", "beach", "lake");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pushed).toEqual([
      ["party", 5, ["beach", "lake"]],
      ["party", 7, ["beach", "lake"]],
      ["party", 9, ["beach", "lake"]],
      ["beach", 1, ["lake"]],
      ["lake", 1, []],
    ]);
  });

  test("a file of exactly one piece is read once", async () => {
    const { run, reads } = setup({ one: { size: PIECE_BYTES } });
    expect(await run("one")).toEqual({ kept: 1, gaveUp: 0 });
    expect(reads).toEqual(["one@0"]);
  });

  test.each(["ended", "mobileData", "noSpace"] as const)(
    "stops in the middle of a piece: %s",
    async (reason) => {
      let asked = 0;
      const { run, reads, landed, cut } = setup(
        { party: { size: 9 * MB }, next: { size: 1 } },
        // Asked before the piece, then again when its first bytes are in.
        { whyStop: () => (++asked > 1 ? reason : undefined) },
      );
      expect(await run("party", "next")).toEqual({ kept: 0, gaveUp: 0, stopped: reason });
      expect(reads).toEqual(["party@0"]);
      expect(cut()).toEqual([true]);
      expect(landed).toEqual([]);
    },
  );

  test("stops before the next file", async () => {
    let isOff = false;
    const { run, reads } = setup(
      { party: { size: 1 }, next: { size: 1 } },
      {
        whyStop: () => (isOff ? "ended" : undefined),
        landed() {
          isOff = true;
          return Promise.resolve();
        },
      },
    );
    expect(await run("party", "next")).toEqual({ kept: 1, gaveUp: 0, stopped: "ended" });
    expect(reads).toEqual(["party@0"]);
  });

  test("running out of space in the middle of a file still lets the smaller files after it come", async () => {
    const { run, reads, landed } = setup(
      { party: { size: 9 * MB }, next: { size: 1 } },
      { whyNotFetch: async (_file, { isRunning }) => (isRunning ? "noSpace" : undefined) },
    );
    expect(await run("party", "next")).toEqual({ kept: 1, gaveUp: 0, stopped: "noSpace" });
    expect(reads).toEqual(["party@0", "next@0"]);
    expect(landed).toEqual(["next"]);
  });

  test("a later file not smaller than one that did not fit is not even asked about", async () => {
    const asked: string[] = [];
    const { run, reads } = setup(
      { big: { size: 5 * MB }, same: { size: 5 * MB }, small: { size: 1 } },
      {
        whyNotFetch(file, { size }) {
          asked.push(file.id);
          return Promise.resolve(size > MB ? "noSpace" : undefined);
        },
      },
    );
    expect(await run("big", "same", "small")).toEqual({ kept: 1, gaveUp: 0, stopped: "noSpace" });
    expect(asked).toEqual(["big", "small"]);
    expect(reads).toEqual(["small@0"]);
  });

  test("the smallest size that did not fit is the limit for the files after it", async () => {
    const asked: string[] = [];
    const { run, landed } = setup(
      { five: { size: 5 * MB }, three: { size: 3 * MB }, four: { size: 4 * MB }, one: { size: 1 } },
      {
        whyNotFetch(file, { size }) {
          asked.push(file.id);
          return Promise.resolve(size >= 2 * MB ? "noSpace" : undefined);
        },
      },
    );
    expect(await run("five", "three", "four", "one")).toEqual({
      kept: 1,
      gaveUp: 0,
      stopped: "noSpace",
    });
    expect(asked).toEqual(["five", "three", "one"]);
    expect(landed).toEqual(["one"]);
  });

  test("a video is asked about whatever its size, as most of it can be here", async () => {
    const { run, landed } = setup(
      { wanted: { size: 2 * MB, isVideo: true }, almost: { size: 3 * MB, isVideo: true } },
      { whyNotFetch: async ({ id }) => (id === "wanted" ? "noSpace" : undefined) },
    );
    expect(await run("wanted", "almost")).toEqual({ kept: 1, gaveUp: 0, stopped: "noSpace" });
    expect(landed).toEqual(["almost"]);
  });

  test("a run overtaken in the middle of a file reads that file again from its start later", async () => {
    let asked = 0;
    const { run, reads, landed, cut } = setup(
      { party: { size: 9 * MB }, next: { size: 1 } },
      { whyStop: () => (++asked === 2 ? "overtaken" : undefined) },
    );
    expect(await run("party")).toEqual({ kept: 0, gaveUp: 0, stopped: "overtaken" });
    expect(cut()).toEqual([true]);
    expect(await run("next", "party")).toEqual({ kept: 2, gaveUp: 0 });
    expect(reads).toEqual(["party@0", "next@0", "party@0", "party@4", "party@8"]);
    expect(landed).toEqual(["next", "party"]);
  });

  test("tells when each file starts, before its first piece", async () => {
    const events: string[] = [];
    const { run } = setup(
      { party: { size: 9 * MB }, next: { size: 1 } },
      {
        fileStarts: (file) => void events.push(`started ${file.id}`),
        whyNotFetch(file, { isRunning }) {
          events.push(`asked ${file.id} ${isRunning}`);
          return Promise.resolve(undefined);
        },
      },
    );
    await run("party", "next");
    expect(events).toEqual([
      "started party",
      "asked party false",
      "asked party true",
      "asked party true",
      "started next",
      "asked next false",
    ]);
  });

  test("no file starts when its drive is not open here", async () => {
    const started: string[] = [];
    const { run } = setup(
      { good: { size: 1 } },
      { driveOf: () => undefined, fileStarts: (file) => void started.push(file.id) },
    );
    await run("good");
    expect(started).toEqual([]);
  });

  test("a file that is too large, gone or empty is passed over", async () => {
    const { run, reads, landed } = setup(
      { huge: { size: 5 * MB }, empty: { size: 0 }, small: { size: 1 } },
      { whyNotFetch: async (_file, { size }) => (size > MB ? "tooLarge" : undefined) },
    );
    expect(await run("huge", "gone", "empty", "small")).toEqual({ kept: 1, gaveUp: 0 });
    expect(landed).toEqual(["small"]);
    expect(reads).not.toContain("huge@0");
  });

  test("a photo that is cleared during the run is not fetched further, nor noted", async () => {
    const unwanted = new Set(["cleared"]);
    const { run, reads, landed } = setup(
      { cleared: { size: 1 }, party: { size: 9 * MB }, small: { size: 1 } },
      {
        isUnwanted: ({ id }) => unwanted.has(id),
        whyNotFetch(file, { isRunning }) {
          if (isRunning || file.id === "small") unwanted.add(file.id);
          return Promise.resolve(undefined);
        },
      },
    );
    expect(await run("cleared", "party", "small")).toEqual({ kept: 0, gaveUp: 0 });
    expect(reads).toEqual(["party@0", "party@4", "small@0"]);
    expect(landed).toEqual([]);
  });

  test("one phone out of reach does not hold up the rest", async () => {
    const { run, landed, logged } = setup({
      slow: "timedOut",
      broken: "breaks",
      good: { size: 1 },
    });
    expect(await run("slow", "broken", "good")).toEqual({ kept: 1, gaveUp: 2 });
    expect(landed).toEqual(["good"]);
    expect(logged).toEqual(["keepAll.gaveUp", "keepAll.gaveUp"]);
  });

  test("a file that is not whole afterwards does not count", async () => {
    const { run, landed } = setup({ holey: { size: 1, notWhole: true } });
    expect(await run("holey")).toEqual({ kept: 0, gaveUp: 0 });
    expect(landed).toEqual([]);
  });

  test("a failed note is logged and the file still counts", async () => {
    const { run, logged } = setup(
      { good: { size: 1 } },
      { landed: () => Promise.reject(new Error("disk")) },
    );
    expect(await run("good")).toEqual({ kept: 1, gaveUp: 0 });
    expect(logged).toEqual(["error"]);
  });

  test("a drive that is not open here is passed over", async () => {
    const { run, reads } = setup({ good: { size: 1 } }, { driveOf: () => undefined });
    expect(await run("good")).toEqual({ kept: 0, gaveUp: 0 });
    expect(reads).toEqual([]);
  });
});

describe("how much of the phone's own drive was read", () => {
  const drive = "ab".repeat(32);

  test.each([
    ["no file of the drive", [{ driveKey: "cd".repeat(32), driveVersion: 9 }], 0],
    ["a file of the drive without driveVersion", [{ driveKey: drive, driveVersion: undefined }], 0],
    [
      "the highest driveVersion of the drive's files",
      [
        { driveKey: drive, driveVersion: 3 },
        { driveKey: drive, driveVersion: 7 },
        { driveKey: drive, driveVersion: 5 },
        { driveKey: "cd".repeat(32), driveVersion: 9 },
      ],
      7,
    ],
  ])("readToOf for %s", (_name, files, length) => {
    expect(readToOf(files, { drive })).toEqual({ drive, length });
  });
});
