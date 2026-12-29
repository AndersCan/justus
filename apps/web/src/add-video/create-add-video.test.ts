import { readFileSync } from "node:fs";
import { COPY_ENCODER, VIDEO_PROFILES, type VideoFile } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { fakeBrowser } from "./testing-kill-marker";
import { fakeAddVideo, madeCopy, phoneClip, settle } from "./testing-add-video";

/** An H.264 clip that already fits the default quality. */
function cleanFile(): VideoFile {
  const path = "../../../../packages/core/fixtures/video/clean.mp4";
  const bytes = new Uint8Array(readFileSync(new URL(path, import.meta.url)));
  return {
    size: bytes.length,
    read: (...[offset, length]) => Promise.resolve(bytes.subarray(offset, offset + length)),
  };
}

test("a video is checked, shrunk, saved and released", async () => {
  const fake = fakeAddVideo();
  expect(await fake.pick("home", [phoneClip("a")])).toBe("picked");
  fake.report({ id: "a", percent: 42 });
  fake.report({ id: "someone-else", percent: 90 });
  expect(fake.rows()).toEqual([
    {
      id: "a",
      name: "a.mov",
      folderId: "home",
      state: "shrinking",
      percent: 42,
      sizes: { original: 120_000_000, default: 19_470_000, high: 38_220_000 },
      canChooseHigh: true,
      quality: "default",
      canCancel: true,
      canRetry: false,
      poster: undefined,
      reason: undefined,
    },
  ]);
  await fake.finishOne();
  expect(fake.rows()).toEqual([
    {
      id: "a",
      name: "a.mov",
      folderId: "home",
      state: "added",
      percent: 100,
      sizes: undefined,
      canChooseHigh: false,
      quality: "default",
      canCancel: false,
      canRetry: false,
      poster: "data:a.jpg",
      reason: undefined,
    },
  ]);
  expect(fake.events).toEqual(["shrink a 720", "save a default to home", "release a"]);
});

test("the log of videos that could not be read or shrunk names no file, album or key", async () => {
  const fake = fakeAddVideo();
  const name = "Oslo hospital.mov";
  await fake.pick("grandma", [
    { id: "a", name, error: "unreadable", detail: "read" },
    { ...phoneClip("b"), name, sha256: "f00d" },
  ]);
  fake.lastShrink().answer(madeCopy("b", 60_000_000));
  await settle();
  expect(fake.logged).toHaveLength(2);
  expect(fake.logged.join("\n")).not.toMatch(/oslo|grandma|f00d/i);
});

test("an empty pick adds nothing", async () => {
  const fake = fakeAddVideo();
  expect([await fake.pick("home", []), fake.lines()]).toEqual(["nothingPicked", []]);
});

describe("what the check refuses", () => {
  const cases = [
    ["an unreadable file", { id: "a", name: "a.mov", error: "unreadable" }, "cannotRead"],
    ["a file still online", { id: "a", name: "a.mov", error: "not-downloaded" }, "notDownloaded"],
    ["a refused file", { id: "a", name: "a.mov", error: "no-access" }, "noAccess"],
    ["a protected file", { id: "a", name: "a.mov", error: "copy-protected" }, "copyProtected"],
    [
      "a video over 4 GB at the default copy",
      phoneClip("a", { durationMs: 14_400_000, bytes: 9_000_000_000 }),
      "tooBig",
    ],
    ["a video the album holds", phoneClip("a", { sha256: "held" }), "alreadyThere"],
    [
      "a device without an encoder",
      phoneClip("a", { canEncode: { short720: false, short1080: false } }),
      "cannotEncode",
    ],
  ] as const;
  test.each(cases)("%s", async (_name, picked, reason) => {
    const fake = fakeAddVideo({ held: ["home/held"] });
    await fake.pick("home", [picked]);
    expect([fake.lines(), fake.events]).toEqual([[`a notAdded ${reason}`], ["release a"]]);
  });
});

test("a video of forty minutes is taken", async () => {
  const fake = fakeAddVideo();
  await fake.pick("home", [phoneClip("a", { durationMs: 2_400_000 })]);
  expect(fake.lines()).toEqual(["a shrinking"]);
});

test("High is not offered when the device cannot encode it", async () => {
  const fake = fakeAddVideo();
  await fake.pick("home", [phoneClip("a", { canEncode: { short720: true, short1080: false } })]);
  fake.addVideo.chooseQuality({ id: "a", quality: "high" });
  const [row] = fake.rows();
  expect([row?.canChooseHigh, row?.quality]).toEqual([false, "default"]);
});

describe("the sizes the person is told", () => {
  const h264 = { codec: "h264", audioChannels: 2, keyframeGapMs: 2000 };

  test("a file copied as it is keeps its size, also when it is over the planned rate", async () => {
    const fake = fakeAddVideo();
    const fits = { ...h264, width: 1280, height: 720, bytes: 20_500_000 };
    await fake.pick("home", [phoneClip("a", fits)]);
    expect([fake.lastShrink().args.mode, fake.rows()[0]?.sizes]).toEqual([
      "remux",
      { original: 20_500_000, default: 20_500_000 },
    ]);
  });

  test("so does one that is copied only in high quality", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a", { ...h264, bytes: 40_000_000 })]);
    expect(fake.rows()[0]?.sizes).toEqual({
      original: 40_000_000,
      default: 19_470_000,
      high: 40_000_000,
    });
  });

  test.each([1000, 100_001, 3_000_000, 19_470_001, 38_220_001, 300_000_000])(
    "no copy is said to be larger than a picked file of %d bytes",
    async (bytes) => {
      const fake = fakeAddVideo();
      await fake.pick("home", [phoneClip("a", { bytes })]);
      const sizes = fake.rows()[0]?.sizes;
      expect(sizes?.original).toBe(bytes);
      expect(Math.max(sizes?.default ?? Infinity, sizes?.high ?? 0)).toBeLessThanOrEqual(bytes);
    },
  );
});

describe("which copy is made", () => {
  test("a file that already fits is copied, also on a device without an encoder", async () => {
    const fake = fakeAddVideo({ sources: new Map([["a", cleanFile()]]) });
    const canEncode = { short720: false, short1080: false };
    await fake.pick("home", [phoneClip("a", { width: 320, height: 240, canEncode })]);
    await settle();
    const { mode, width, height } = fake.lastShrink().args;
    expect({ mode, width, height }).toEqual({ mode: "remux", width: 320, height: 240 });
  });

  describe("on a phone, which keeps the file to itself", () => {
    const fits = {
      codec: "h264",
      width: 1280,
      height: 720,
      bytes: 15_000_000,
      audioChannels: 2,
      keyframeGapMs: 2000,
    };

    async function copyIsRefused() {
      const fake = fakeAddVideo();
      await fake.pick("home", [phoneClip("a", fits)]);
      expect(fake.lastShrink().args.mode).toBe("remux");
      fake.lastShrink().answer(madeCopy("a", 14_000_000));
      await settle();
      fake.lastSave().answer({ reason: "cannotShrink" });
      await settle();
      expect(fake.lastShrink().args.mode).toBe("encode");
      return fake;
    }

    test("a copy the backend refuses is encoded once and saved", async () => {
      const fake = await copyIsRefused();
      fake.lastShrink().answer(madeCopy("a", 13_000_000));
      await settle();
      fake.lastSave().answer({ id: "entry" });
      await settle();
      expect([fake.lines(), fake.events]).toEqual([
        ["a added"],
        [
          "shrink a 720",
          "save a default to home",
          "shrink a 720",
          "save a default to home",
          "release a",
        ],
      ]);
    });

    test("the row shows shrinking and its progress again, not a full bar", async () => {
      const fake = await copyIsRefused();
      expect(fake.rows()).toMatchObject([{ state: "shrinking", percent: 0 }]);
      fake.report({ id: "a", percent: 40 });
      expect(fake.rows()).toMatchObject([{ state: "shrinking", percent: 40 }]);
    });

    test("stopped by the system, that encode starts again by itself and copies nothing", async () => {
      const fake = await copyIsRefused();
      fake.lastShrink().answer({ error: "interrupted" });
      await settle();
      expect(fake.lines()).toEqual(["a shrinking"]);
      expect(fake.lastShrink().args.mode).toBe("encode");
    });

    test("an encoded file the backend refuses too is not tried again", async () => {
      const fake = await copyIsRefused();
      fake.lastShrink().answer(madeCopy("a", 13_000_000));
      await settle();
      fake.lastSave().answer({ reason: "cannotShrink" });
      await settle();
      expect(fake.lines()).toEqual(["a notAdded cannotShrink"]);
    });

    test("a cancel during that encode stops it", async () => {
      const fake = await copyIsRefused();
      fake.addVideo.cancel("a");
      await settle();
      fake.lastShrink().answer({ error: "cancelled" });
      await settle();
      expect(fake.events.slice(-2)).toEqual(["stop a", "release a"]);
      expect(fake.lines()).toEqual(["a notAdded cancelled"]);
    });
  });

  test("a copy a little larger than its source is kept, since its index can take more room", async () => {
    const fake = fakeAddVideo({ sources: new Map([["a", cleanFile()]]) });
    await fake.pick("home", [phoneClip("a", { bytes: 7_570_000 })]);
    await settle();
    fake.lastShrink().answer(madeCopy("a", 7_600_000));
    await settle();
    expect(fake.events).toEqual(["shrink a 1080", "save a default to home"]);
    expect(fake.lastSave().args.file.encoder).toBe(COPY_ENCODER);
  });

  test("a copy much larger than its source is encoded instead", async () => {
    const fake = fakeAddVideo({ sources: new Map([["a", cleanFile()]]) });
    await fake.pick("home", [phoneClip("a", { bytes: 7_570_000 })]);
    await settle();
    fake.lastShrink().answer(madeCopy("a", 7_700_000));
    await settle();
    expect(fake.lastShrink().args.mode).toBe("encode");
  });

  test("a copy that does not work out is encoded instead", async () => {
    const fake = fakeAddVideo({ sources: new Map([["a", cleanFile()]]) });
    await fake.pick("home", [phoneClip("a")]);
    await settle();
    fake.lastShrink().answer({ error: "unsupported-source" });
    await settle();
    expect([fake.lastShrink().args.mode, fake.lines()]).toEqual(["encode", ["a shrinking"]]);
  });

  test("a result larger than the source is made again a few times, each smaller, then refused for good", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a", { bytes: 22_000_000 })]);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      fake.lastShrink().answer(madeCopy("a", 22_500_000));
      await settle();
    }
    expect([fake.events, fake.lines()]).toEqual([
      ["shrink a 720", "shrink a 720", "shrink a 616", "shrink a 430", "release a"],
      ["a notAdded cannotEncode"],
    ]);
  });

  test("a result the backend would refuse for its length is made again at a lower rate", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a")]);
    const first = fake.lastShrink().args;
    fake.lastShrink().answer(madeCopy("a", 26_000_000));
    await settle();
    const second = fake.lastShrink().args;
    expect([second.width, second.height]).toEqual([1280, 720]);
    expect(second.videoBitrate).toBeLessThan(first.videoBitrate);
    fake.lastShrink().answer(madeCopy("a", 19_000_000));
    await settle();
    expect(fake.events).toEqual(["shrink a 720", "shrink a 720", "save a default to home"]);
  });

  test("an encode that is already too large is stopped, and made again at once", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a")]);
    fake.report({ id: "a", percent: 10, bytes: 8_000_000 });
    expect(fake.events).toEqual(["shrink a 720"]);
    fake.report({ id: "a", percent: 30, bytes: 24_000_000 });
    fake.report({ id: "a", percent: 31, bytes: 25_000_000 });
    fake.lastShrink().answer({ error: "cancelled" });
    await settle();
    const [shortSide] = [fake.lastShrink().args.height];
    expect(fake.events).toEqual(["shrink a 720", "stop a", `shrink a ${shortSide}`]);
    expect(shortSide).toBeLessThan(400);
    fake.lastShrink().answer(madeCopy("a", 19_000_000));
    await settle();
    expect(fake.lines()).toEqual(["a saving"]);
  });

  test("High that does not fit ends as the default, on the row and in the album", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a")]);
    fake.addVideo.chooseQuality({ id: "a", quality: "high" });
    fake.lastShrink().answer({ error: "cancelled" });
    await settle();
    for (const bytes of [130_000_000, 80_000_000]) {
      fake.lastShrink().answer(madeCopy("a", bytes));
      await settle();
    }
    fake.lastShrink().answer(madeCopy("a", 19_000_000));
    await settle();
    expect(fake.events.at(-1)).toBe("save a default to home");
    expect(fake.rows()).toMatchObject([{ quality: "default", canChooseHigh: false }]);
  });

  test("the numbers of a job are those of the core table", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a")]);
    const { videoBitrate, audioBitrate, framesPerSecond } = VIDEO_PROFILES.default;
    expect(fake.lastShrink().args).toEqual({
      id: "a",
      mode: "encode",
      width: 1280,
      height: 720,
      videoBitrate,
      audioBitrate,
      maxFps: framesPerSecond,
      keyframeSeconds: 2,
    });
  });
});

describe("interruptions", () => {
  test("the app is in the background and the system stops the job: it starts once more by itself", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a")]);
    fake.lastShrink().answer({ error: "interrupted" });
    await settle();
    await fake.finishOne();
    expect(fake.lines()).toEqual(["a added"]);
  });

  test("stopped twice, it ends with a retry, the next one goes on, and the file is kept", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a"), phoneClip("b")]);
    for (const _ of [1, 2]) {
      fake.lastShrink().answer({ error: "interrupted" });
      await settle();
    }
    expect([fake.lines(), fake.rows()[0]?.canRetry]).toEqual([
      ["a notAdded interrupted", "b shrinking"],
      true,
    ]);
    fake.addVideo.retry("a");
    await fake.finishOne();
    await fake.finishOne();
    expect([fake.lines(), fake.events.filter((e) => e.startsWith("release"))]).toEqual([
      ["b added", "a added"],
      ["release b", "release a"],
    ]);
  });

  test("dismissing it gives up the retry and releases the file", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a")]);
    for (const _ of [1, 2]) {
      fake.lastShrink().answer({ error: "interrupted" });
      await settle();
    }
    fake.addVideo.dismiss("a");
    expect([fake.lines(), fake.events.at(-1)]).toEqual([[], "release a"]);
  });

  test("a call or a locked screen only slows it down: progress stops and goes on", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a")]);
    fake.report({ id: "a", percent: 30 });
    await settle();
    fake.report({ id: "a", percent: 31 });
    await fake.finishOne();
    expect(fake.lines()).toEqual(["a added"]);
  });

  test("no space, before or during the shrink or while saving", async () => {
    const fake = fakeAddVideo();
    await fake.pick("home", [phoneClip("a"), phoneClip("b")]);
    fake.lastShrink().answer({ error: "no-space" });
    await settle();
    fake.lastShrink().answer(madeCopy("b"));
    await settle();
    fake.lastSave().answer({ reason: "noSpace" });
    await settle();
    expect([fake.lines(), fake.events.filter((e) => e.startsWith("release"))]).toEqual([
      ["a notAdded noSpace", "b notAdded noSpace"],
      ["release a", "release b"],
    ]);
  });
});

describe("the app is closed while videos are added", () => {
  /** A page that adds a and b to the album home, up to the save of a. */
  async function addTwo() {
    const browser = fakeBrowser();
    const page = browser.openPage();
    const fake = fakeAddVideo({ marker: page.marker });
    await fake.pick("home", [phoneClip("a"), phoneClip("b")]);
    fake.lastShrink().answer(madeCopy("a"));
    await settle();
    return { browser, page, fake };
  }

  test("the next start names the running video and the waiting one, once, and starts nothing", async () => {
    const { browser, page } = await addTwo();
    page.close();
    const next = fakeAddVideo({ marker: browser.openPage().marker });
    await settle();
    const later = fakeAddVideo({ marker: browser.openPage().marker });
    await settle();
    expect([next.lines(), later.lines(), next.rows()[0]?.canRetry]).toEqual([
      ["a notAdded closedWhileAdding", "b notAdded closedWhileAdding"],
      [],
      false,
    ]);
  });

  test("a video that landed as the app was closed gets no word, and its save is left alone", async () => {
    const { browser, page } = await addTwo();
    page.close();
    const next = fakeAddVideo({
      marker: browser.openPage().marker,
      albums: [{ folderId: "home", sha256: "sha-a" }],
    });
    await settle();
    expect([next.lines(), next.events]).toEqual([["b notAdded closedWhileAdding"], []]);
  });

  test("the same file in another album does not count, and a save that still runs is stopped before the word", async () => {
    const { browser, page } = await addTwo();
    page.close();
    const next = fakeAddVideo({
      marker: browser.openPage().marker,
      albums: [{ folderId: "work", sha256: "sha-a" }],
    });
    await settle();
    expect([next.lines()[0], next.events]).toEqual([
      "a notAdded closedWhileAdding",
      ["cancel job-1"],
    ]);
  });

  test("a second tab says nothing about videos that the first one still adds", async () => {
    const { browser, page, fake } = await addTwo();
    const second = fakeAddVideo({ marker: browser.openPage().marker });
    await settle();
    page.close();
    const third = fakeAddVideo({ marker: browser.openPage().marker });
    await settle();
    expect([second.lines(), fake.lines(), third.lines().length]).toEqual([
      [],
      ["a saving", "b waiting"],
      2,
    ]);
  });

  test("albums that cannot be read leave the videos for the start after", async () => {
    const { browser, page } = await addTwo();
    page.close();
    const unsure = fakeAddVideo({ marker: browser.openPage().marker, albums: "unreadable" });
    await settle();
    const next = fakeAddVideo({ marker: browser.openPage().marker });
    await settle();
    expect([unsure.lines(), next.lines().length]).toEqual([[], 2]);
  });

  test("nothing is remembered of videos that have ended", async () => {
    const { browser, fake } = await addTwo();
    const during = browser.stored.size;
    fake.lastSave().answer({ id: "entry-a" });
    await settle();
    fake.addVideo.cancel("b");
    await settle();
    expect([during, browser.stored.size]).toEqual([1, 0]);
  });
});

/** Brings video a to each state in which it is still being added. */
const states = ["shrinking", "saving", "switched"] as const;
async function bringTo(state: (typeof states)[number]) {
  const fake = fakeAddVideo();
  await fake.pick("home", [phoneClip("a"), phoneClip("b")]);
  if (state === "saving") {
    fake.lastShrink().answer(madeCopy("a"));
    await settle();
  }
  if (state === "switched") {
    fake.addVideo.chooseQuality({ id: "a", quality: "high" });
    await settle();
  }
  expect(fake.lines()).toEqual([`a ${state === "switched" ? "checking" : state}`, "b waiting"]);
  return fake;
}

describe("High", () => {
  test("pressed while shrinking: the job stops, then runs again at High", async () => {
    const fake = await bringTo("shrinking");
    const first = fake.lastShrink();
    fake.addVideo.chooseQuality({ id: "a", quality: "high" });
    await settle();
    expect(fake.lines()).toEqual(["a checking", "b waiting"]);
    first.answer({ error: "cancelled" });
    await settle();
    await fake.finishOne();
    expect(fake.events.slice(0, 5)).toEqual([
      "shrink a 720",
      "stop a",
      "shrink a 1080",
      "save a high to home",
      "release a",
    ]);
  });

  test("pressed while saving, and the save lands anyway: the entry is removed before High starts", async () => {
    const fake = await bringTo("saving");
    fake.addVideo.chooseQuality({ id: "a", quality: "high" });
    await settle();
    fake.lastSave().answer({ id: "entry-a" });
    await settle();
    expect(fake.events.slice(2)).toEqual(["remove entry-a from home", "shrink a 1080"]);
  });

  test("the album's list still shows the entry that was taken out: High starts all the same", async () => {
    const held: string[] = [];
    const fake = fakeAddVideo({ held });
    await fake.pick("home", [phoneClip("a")]);
    fake.lastShrink().answer(madeCopy("a"));
    await settle();
    fake.addVideo.chooseQuality({ id: "a", quality: "high" });
    held.push("home/sha-a");
    fake.lastSave().answer({ id: "entry-a" });
    await settle();
    expect(fake.lines()).toEqual(["a shrinking"]);
  });

  test("pressed while it waits, the video is made in High when its turn comes; after the end nothing changes", async () => {
    const fake = await bringTo("shrinking");
    fake.addVideo.chooseQuality({ id: "b", quality: "high" });
    await fake.finishOne();
    fake.addVideo.chooseQuality({ id: "a", quality: "high" });
    await settle();
    expect(fake.rows().map((row) => `${row.id} ${row.state} ${row.quality}`)).toEqual([
      "a added default",
      "b shrinking high",
    ]);
  });

  test("back to the default before it starts again", async () => {
    const fake = await bringTo("switched");
    fake.addVideo.chooseQuality({ id: "a", quality: "default" });
    fake.lastShrink().answer({ error: "cancelled" });
    await settle();
    expect(fake.events).toEqual(["shrink a 720", "stop a", "shrink a 720"]);
  });
});

describe("cancel", () => {
  test.each(states)("while %s: it is released and the next one starts", async (state) => {
    const fake = await bringTo(state);
    fake.addVideo.cancel("a");
    if (state === "saving") {
      fake.lastSave().answer({ reason: "cancelled" });
    } else {
      fake.lastShrink().answer({ error: "cancelled" });
    }
    await settle();
    expect([fake.lines(), fake.events.includes("release a")]).toEqual([
      ["a notAdded cancelled", "b shrinking"],
      true,
    ]);
  });

  test("a save that lands after the cancel is removed before the next video starts", async () => {
    const fake = await bringTo("saving");
    fake.addVideo.cancel("a");
    await settle();
    expect(fake.lines()).toEqual(["a notAdded cancelled", "b waiting"]);
    fake.lastSave().answer({ id: "entry-a" });
    await settle();
    expect(fake.events.slice(2)).toEqual(["remove entry-a from home", "release a", "shrink b 720"]);
  });

  test("a job that never stops does not hold up the next video", async () => {
    const fake = fakeAddVideo({ patience: "none" });
    await fake.pick("home", [phoneClip("a"), phoneClip("b")]);
    fake.addVideo.cancel("a");
    await settle();
    expect(fake.lines()).toEqual(["a notAdded cancelled", "b shrinking"]);
  });

  test("a waiting video leaves the queue and is released", async () => {
    const fake = await bringTo("shrinking");
    fake.addVideo.cancel("b");
    expect([fake.lines(), fake.events.at(-1)]).toEqual([
      ["b notAdded cancelled", "a shrinking"],
      "release b",
    ]);
  });
});

test("two albums at once: one video at a time, each into its own album", async () => {
  const fake = fakeAddVideo();
  await fake.pick("home", [phoneClip("a")]);
  await fake.pick("trip", [phoneClip("b")]);
  await fake.finishOne();
  await fake.finishOne();
  expect(fake.events).toEqual([
    "shrink a 720",
    "save a default to home",
    "release a",
    "shrink b 720",
    "save b default to trip",
    "release b",
  ]);
});

test("leaving an album mid-job stops its videos; the other album's go on", async () => {
  const fake = fakeAddVideo();
  await fake.pick("home", [phoneClip("a"), phoneClip("b")]);
  await fake.pick("trip", [phoneClip("c")]);
  fake.addVideo.actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "home" } });
  fake.lastShrink().answer({ error: "cancelled" });
  await settle();
  expect(fake.lines()).toEqual([
    "b notAdded addRightLost",
    "a notAdded addRightLost",
    "c shrinking",
  ]);
});

test("an album left while its videos are read: they end before any work", async () => {
  const lost = new Set<string>();
  const fake = fakeAddVideo({ lost });
  const picked = fake.pick("home", [phoneClip("a")]);
  lost.add("home");
  fake.addVideo.actor.send({ type: "ADD_RIGHT_LOST", payload: { folderId: "home" } });
  await picked;
  expect([fake.lines(), fake.events]).toEqual([["a notAdded addRightLost"], ["release a"]]);
});

describe("the same video twice in one pick", () => {
  async function pickTwice() {
    const fake = fakeAddVideo();
    const twin = { sha256: "same" };
    await fake.pick("home", [phoneClip("a", twin), phoneClip("b", twin)]);
    await fake.finishOne();
    return fake;
  }

  test("the second is refused before any work, also while the album's list is still old", async () => {
    const fake = await pickTwice();
    expect(fake.lines()).toEqual(["a added", "b notAdded alreadyThere"]);
  });

  test("deleted from the album and picked again, it is added again", async () => {
    const fake = await pickTwice();
    await fake.pick("home", [phoneClip("c", { sha256: "same" })]);
    expect(fake.lines().at(-1)).toBe("c shrinking");
  });
});

test("the videos of a mixed pick of twenty wait for the photos, then go in picked order", async () => {
  const ids = Array.from({ length: 8 }, (_, index) => `v${index}`);
  const fake = fakeAddVideo();
  const { actor } = fake.addVideo;
  actor.send({ type: "PHOTOS_STARTED" });
  await fake.pick(
    "home",
    ids.map((id) => phoneClip(id)),
  );
  const lines = ids.map((id) => (id === "v0" ? "v0 waitingForPhotos" : `${id} waiting`));
  expect([fake.lines(), fake.events]).toEqual([lines, []]);
  fake.addVideo.cancel("v3");
  actor.send({ type: "PHOTOS_ENDED" });
  await settle();
  const kept = ids.filter((id) => id !== "v3");
  for (const _ of kept) {
    await fake.finishOne();
  }
  expect(fake.lines()).toEqual(["v3 notAdded cancelled", ...kept.map((id) => `${id} added`)]);
});
