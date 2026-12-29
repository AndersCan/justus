import { describe, expect, it } from "vite-plus/test";
import {
  ascii,
  joined,
  jpeg,
  type Size,
  u32,
} from "../../../../packages/core/src/photos/inspect/testing-photo.ts";
import {
  clap,
  gridItem,
  heic,
  photoItem,
  type TestItem,
} from "../../../../packages/core/src/photos/inspect/testing-heic.ts";
import { createFakeFiles, type FakeFiles } from "../../test/fakes/fake-files.ts";
import type { ConvertJob, HostConvert } from "./convert-port.ts";
import { createFormatMaker, type FormatMaker, type FormatMakerDeps } from "./format-maker.ts";
import type { FormatAsk, FormatMade, FormatNo } from "./format-messages.ts";
import {
  BAD_FILES,
  CONVERTED,
  createPhones,
  listMade,
  ORIGINAL,
  putPhoto,
  settle,
  testDrive,
} from "./format-testing.ts";
import { createMadeFiles } from "./made-files.ts";
import type { OriginalRef } from "./open-original.ts";

const HOUR = 3_600_000;
const NOTE = "/data/converting.json";

function askFor(photo: string, options: { ask?: string } = {}): FormatAsk {
  const { ask = photo } = options;
  const key = "a".repeat(64);
  return { kind: "formatAsk", ask, album: key, drive: key, photo, want: "jpeg-1" };
}

function cropped(item: TestItem, shown: Size): TestItem {
  return { ...item, properties: [...item.properties, clap(shown)] };
}

interface TiledHeicOptions {
  tile: Size;
  shown: Size;
  /** Of the grid before its crop. All tiles together when left out. */
  whole?: Size;
}

function tiledHeic(options: TiledHeicOptions): Uint8Array {
  const { tile, shown } = options;
  const columns = Math.ceil(shown.width / tile.width);
  const rows = Math.ceil(shown.height / tile.height);
  const all = { width: columns * tile.width, height: rows * tile.height };
  const { whole = all } = options;
  const ids = Array.from({ length: rows * columns }, (_, at) => at + 2);
  const first = photoItem(2, tile);
  return heic({
    items: [
      cropped(gridItem(1, { ...whole, rows, columns }), shown),
      ...ids.map((id) => ({ ...first, id })),
    ],
    references: [{ type: "dimg", from: 1, to: ids }],
  });
}

interface World {
  fs: FakeFiles;
  clock: { now: number };
  jobs: ConvertJob[];
  answers: { to: string; answer: FormatMade | FormatNo }[];
  deps: FormatMakerDeps;
  maker: FormatMaker;
  own: ReturnType<typeof testDrive>;
  adder: ReturnType<typeof testDrive>;
  photos: Map<string, OriginalRef>;
  add(id: string, bytes?: Uint8Array): Promise<OriginalRef>;
}

/** Ben's phone, which has Ada's originals. `allowed` may ask it. */
async function world(
  options: { convert?: (job: ConvertJob, fs: FakeFiles) => ReturnType<HostConvert> } = {},
): Promise<World> {
  const fs = createFakeFiles();
  const clock = { now: 1_000_000 };
  const store = createPhones().add();
  const own = testDrive(await store.openOwn("ben"));
  const adder = testDrive(await store.openOwn("ada"));
  const photos = new Map<string, OriginalRef>();
  const jobs: ConvertJob[] = [];
  const answers: World["answers"] = [];
  const now = () => clock.now;
  const madeFiles = createMadeFiles({
    fs,
    dir: "/data",
    name: "made.json",
    isDownloadAll: () => false,
    now,
    driveOf: () => Promise.resolve(own),
  });
  const deps: FormatMakerDeps = {
    fs,
    workFolder: "/cache/work",
    crashNote: NOTE,
    convert(job) {
      jobs.push(job);
      if (options.convert) return options.convert(job, fs);
      fs.writeFileSync(job.out, CONVERTED);
      return Promise.resolve("made");
    },
    mayAsk: (sender) => Promise.resolve(sender !== "stranger"),
    photoFor: ({ photo }) => Promise.resolve(photos.get(photo)),
    hasRoom: () => true,
    ownDriveOf: () => Promise.resolve(own),
    madeFiles,
    send: (to, answer) => answers.push({ to, answer }),
    now,
  };
  async function add(id: string, bytes = ORIGINAL): Promise<OriginalRef> {
    const photo = await putPhoto(adder, { id, bytes });
    photos.set(id, photo);
    return photo;
  }
  await add("beach");
  return {
    fs,
    clock,
    jobs,
    answers,
    deps,
    maker: createFormatMaker(deps),
    own,
    adder,
    photos,
    add,
  };
}

function whys({ answers }: World): string[] {
  return answers.map(({ answer }) => (answer.kind === "formatNo" ? answer.why : "made"));
}

describe("an ask that is allowed", () => {
  it("is answered with a clean JPEG in this phone's own drive", async () => {
    const ben = await world();
    ben.maker.received("dan", askFor("beach"));
    await settle();
    const path = "/made/beach/1.jpg";
    const [entry] = await listMade(ben.own);
    expect({ answers: ben.answers, entry, hdr: ben.jobs[0]?.hdr }).toEqual({
      answers: [
        {
          to: "dan",
          answer: { kind: "formatMade", ask: "beach", path, bytes: CONVERTED.length },
        },
      ],
      entry: {
        path,
        size: CONVERTED.length,
        metadata: {
          v: 1,
          of: ben.adder.discoveryKey,
          bytes: CONVERTED.length,
          width: 64,
          height: 48,
          hdr: "yes",
        },
      },
      hdr: true,
    });
  });

  it("leaves nothing in the work folder", async () => {
    const ben = await world();
    ben.maker.received("dan", askFor("beach"));
    await settle();
    expect(ben.fs.readdirSync("/cache/work")).toEqual([]);
  });

  it("uses the file it made before", async () => {
    const ben = await world();
    ben.maker.received("dan", askFor("beach"));
    await settle();
    ben.maker.received("eva", askFor("beach"));
    await settle();
    expect({ jobs: ben.jobs.length, whys: whys(ben) }).toEqual({ jobs: 1, whys: ["made", "made"] });
  });

  it("makes the file anew at a new path once it was deleted", async () => {
    const ben = await world();
    ben.maker.received("dan", askFor("beach"));
    await settle();
    ben.clock.now += 10_000;
    await ben.maker.emptyCache();
    ben.maker.received("dan", askFor("beach"));
    await settle();
    expect(ben.answers.map(({ answer }) => ("path" in answer ? answer.path : answer.why))).toEqual([
      "/made/beach/1.jpg",
      "/made/beach/2.jpg",
    ]);
  });

  it("does not offer a file that is in another phone's drive", async () => {
    const ben = await world();
    const photo = await ben.add("cake");
    const file = { drive: ben.adder, path: "/made/cake/9.jpg", bytes: 5 };
    await ben.deps.madeFiles.keep(photo, { file, isOwn: false, isForPage: true });
    ben.maker.received("dan", askFor("cake"));
    await settle();
    expect(ben.answers[0]?.answer).toMatchObject({ path: "/made/cake/1.jpg" });
  });
});

describe("an ask that is not allowed", () => {
  it("gets the same no, whatever the reason", async () => {
    const ben = await world();
    ben.maker.received("stranger", askFor("beach", { ask: "1" }));
    ben.maker.received("dan", askFor("unknown", { ask: "1" }));
    await settle();
    const no = { kind: "formatNo", ask: "1", why: "no" };
    expect({ answers: ben.answers.map(({ answer }) => answer), jobs: ben.jobs }).toEqual({
      answers: [no, no],
      jobs: [],
    });
  });

  it("gets the same answers for a photo that is here and one that is not when it is sent 1,000 times", async () => {
    const ben = await world();
    for (let n = 0; n < 1_000; n++) ben.maker.received("stranger", askFor("beach"));
    await settle();
    const forBeach = whys(ben);
    ben.answers.length = 0;
    for (let n = 0; n < 1_000; n++) ben.maker.received("stranger", askFor("unknown"));
    await settle();
    expect(whys(ben)).toEqual(forBeach);
    expect([forBeach.length, forBeach.filter((why) => why === "no").length]).toEqual([1_000, 4]);
  });
});

it("a lookup that failed is answered with later, which nobody remembers", async () => {
  const ben = await world();
  ben.deps.photoFor = () => Promise.reject(new Error("album is closing"));
  ben.maker.received("dan", askFor("beach"));
  await settle();
  expect([whys(ben), ben.jobs]).toEqual([["later"], []]);
});

it("a Viewer's own phone converts for its own page", async () => {
  const ben = await world();
  ben.deps.mayAsk = () => Promise.resolve(false);
  const photo = await ben.add("cake");
  expect(await ben.maker.makeHere(photo)).toMatchObject({ path: "/made/cake/1.jpg" });
});

describe("what this phone does not convert", () => {
  it("never waits for bytes that are not here", async () => {
    const ben = await world();
    await ben.adder.clear("/photos/beach.jpg");
    // On a real drive this read asks other phones.
    ben.adder.readRange = () => new Promise(() => {});
    ben.maker.received("dan", askFor("beach"));
    await settle();
    expect([whys(ben), ben.jobs]).toEqual([["later"], []]);
  });

  it("refuses a photo over 52 megapixels", async () => {
    const ben = await world();
    await ben.add("wall", jpeg({ width: 10_000, height: 5_201 }));
    ben.maker.received("dan", askFor("wall"));
    await settle();
    expect([whys(ben), ben.jobs]).toEqual([["cannot"], []]);
  });

  it("converts a photo of a 50 megapixel camera, which is a little over 50 million pixels", async () => {
    const ben = await world();
    await ben.add("beach", jpeg({ width: 8160, height: 6144 }));
    ben.maker.received("dan", askFor("beach"));
    await settle();
    expect(ben.jobs).toHaveLength(1);
  });

  it.each([
    ["an iPhone", { width: 8064, height: 6048 }],
    ["a Samsung", { width: 8160, height: 6120 }],
    ["a wide panorama, with more behind its edges,", { width: 13_000, height: 3900 }],
  ])("converts a HEIC of %s with 50 megapixels in tiles", async (_name, shown) => {
    const ben = await world();
    await ben.add("beach", tiledHeic({ tile: { width: 512, height: 512 }, shown }));
    ben.maker.received("dan", askFor("beach"));
    await settle();
    expect(ben.jobs).toHaveLength(1);
  });

  const large = { width: 15_000, height: 15_000 };
  const small = { width: 64, height: 48 };
  it.each([
    ["a crop", heic({ items: [cropped(photoItem(1, large), small)] })],
    ["a grid", tiledHeic({ tile: large, shown: small, whole: small })],
  ])("counts what %s hides: a decoder works through it", async (_name, bytes) => {
    const ben = await world();
    await ben.add("wall", bytes);
    ben.maker.received("dan", askFor("wall"));
    await settle();
    expect([ben.photos.get("wall")?.facts, whys(ben), ben.jobs]).toMatchObject([
      small,
      ["cannot"],
      [],
    ]);
  });

  it("looks at the bytes, not only at what the record says", async () => {
    const ben = await world();
    const bytes = jpeg({ width: 10_000, height: 5_201 });
    const wall = await ben.add("wall", bytes);
    ben.photos.set("wall", { ...wall, facts: { ...wall.facts, width: 10, height: 10 } });
    ben.maker.received("dan", askFor("wall"));
    await settle();
    expect([whys(ben), ben.jobs]).toEqual([["cannot"], []]);
  });

  it("refuses a file whose size is not the one in its record", async () => {
    const ben = await world();
    const photo = await ben.add("cut");
    const facts = { ...photo.facts, bytes: photo.facts.bytes + 1 };
    ben.photos.set("cut", { ...photo, facts });
    ben.maker.received("dan", askFor("cut"));
    await settle();
    expect([whys(ben), ben.jobs]).toEqual([["cannot"], []]);
  });

  it("never gives a video to the converter, whatever its record says", async () => {
    const ben = await world();
    const video = joined(u32(20), ascii("ftypisom"), u32(0), ascii("mp42"));
    const photo = await ben.add("film", video);
    const facts = { ...photo.facts, format: "heic", width: 10, height: 10 } as const;
    ben.maker.received("dan", askFor("film"));
    await settle();
    ben.photos.set("film", { ...photo, facts });
    ben.maker.received("dan", askFor("film"));
    await settle();
    expect([whys(ben), ben.jobs]).toEqual([["cannot", "cannot"], []]);
  });

  it("does nothing for an album that is gone", async () => {
    const ben = await world();
    ben.deps.ownDriveOf = () => Promise.resolve(undefined);
    const maker = createFormatMaker(ben.deps);
    maker.received("dan", askFor("beach"));
    await settle();
    expect([whys(ben), ben.jobs]).toEqual([["later"], []]);
  });
});

describe("what the converter answers", () => {
  it.each(BAD_FILES)("is checked: %s is never offered", async (_name, bytes) => {
    const ben = await world({
      convert(job, fs) {
        fs.writeFileSync(job.out, bytes);
        return Promise.resolve("made");
      },
    });
    ben.maker.received("dan", askFor("beach"));
    await settle();
    const stored = await listMade(ben.own);
    expect([whys(ben), stored]).toEqual([["cannot"], []]);
  });

  it("counts as cannot when it says made and there is no file", async () => {
    const ben = await world({ convert: () => Promise.resolve("made") });
    ben.maker.received("dan", askFor("beach"));
    await settle();
    expect(whys(ben)).toEqual(["cannot"]);
  });

  it.each(["cannot", "later"] as const)("is passed on when it is %s", async (answer) => {
    const ben = await world({ convert: () => Promise.resolve(answer) });
    ben.maker.received("dan", askFor("beach"));
    await settle();
    expect(whys(ben)).toEqual([answer]);
  });

  it("keeps HDR asked for when only the record says the photo has it", async () => {
    const ben = await world();
    const photo = await ben.add("flat", jpeg({ width: 64, height: 48 }));
    ben.photos.set("flat", { ...photo, facts: { ...photo.facts, hdr: "yes" } });
    ben.maker.received("dan", askFor("flat"));
    await settle();
    expect(ben.jobs[0]?.hdr).toBe(true);
  });
});

/** A converter whose jobs end only when the test says so. */
async function slowWorld() {
  const running = { now: 0, most: 0, finish: [] as (() => void)[] };
  const ben = await world({
    convert: (job, fs) =>
      new Promise((resolve) => {
        running.now += 1;
        running.most = Math.max(running.most, running.now);
        running.finish.push(() => {
          running.now -= 1;
          fs.writeFileSync(job.out, CONVERTED);
          resolve("made");
        });
      }),
  });
  async function finishOne(): Promise<void> {
    running.finish.shift()?.();
    await settle();
  }
  return { ben, running, finishOne };
}

describe("the limits", () => {
  it("answers later when the phone has no space for the copy and the JPEG", async () => {
    const ben = await world();
    const asked: number[] = [];
    ben.deps.hasRoom = (bytes) => {
      asked.push(bytes);
      return false;
    };
    createFormatMaker(ben.deps).received("dan", askFor("beach"));
    await settle();
    expect([whys(ben), ben.jobs, asked]).toEqual([["later"], [], [2 * ORIGINAL.length]]);
  });

  it("looks up 4 photos of one person at a time", async () => {
    const ben = await world();
    let lookups = 0;
    ben.deps.photoFor = () => {
      lookups += 1;
      return new Promise(() => {});
    };
    for (let n = 0; n < 1_000; n++) ben.maker.received("dan", askFor("beach"));
    await settle();
    expect([lookups, ben.answers.length]).toEqual([4, 996]);
  });

  it("looks up 1,200 asks of one person in an hour, also when each ends in no", async () => {
    const ben = await world();
    let lookups = 0;
    ben.deps.photoFor = () => {
      lookups += 1;
      return Promise.resolve(undefined);
    };
    for (let n = 0; n < 1_300; n++) {
      ben.maker.received("dan", askFor("gone"));
      await settle();
    }
    const ofDan = [lookups, whys(ben).filter((why) => why === "later").length];
    ben.maker.received("eva", askFor("gone"));
    await settle();
    ben.clock.now += HOUR;
    ben.maker.received("dan", askFor("gone"));
    await settle();
    expect([ofDan, whys(ben).slice(-2)]).toEqual([
      [1_200, 100],
      ["no", "no"],
    ]);
  });

  it("lets 4 asks of one person wait for the album's lists, and holds nothing of the others", async () => {
    const ben = await world();
    let waiting = 0;
    ben.deps.mayAsk = () => {
      waiting += 1;
      return new Promise(() => {});
    };
    for (let n = 0; n < 1_000; n++) ben.maker.received("dan", askFor("beach"));
    await settle();
    expect([waiting, ben.answers.length, new Set(whys(ben))]).toEqual([4, 996, new Set(["later"])]);
  });

  it("converts one at a time, and shares the work for one photo", async () => {
    const { ben, running, finishOne } = await slowWorld();
    await ben.add("cake");
    ben.maker.received("dan", askFor("beach"));
    ben.maker.received("eva", askFor("beach"));
    ben.maker.received("eva", askFor("cake"));
    await settle();
    await finishOne();
    await finishOne();
    expect({ most: running.most, jobs: ben.jobs.length, whys: whys(ben) }).toEqual({
      most: 1,
      jobs: 2,
      whys: ["made", "made", "made"],
    });
  });

  it("does its own page's photo before those of others", async () => {
    const { ben, finishOne } = await slowWorld();
    await ben.add("cake");
    const dog = await ben.add("dog");
    ben.maker.received("dan", askFor("beach"));
    ben.maker.received("dan", askFor("cake"));
    await settle();
    const own = ben.maker.makeHere(dog);
    await settle();
    await finishOne();
    await finishOne();
    expect([await own, whys(ben)]).toMatchObject([{ path: "/made/dog/1.jpg" }, ["made"]]);
  });

  it("does not start what was asked over 150 seconds ago", async () => {
    const { ben, finishOne } = await slowWorld();
    await ben.add("cake");
    ben.maker.received("dan", askFor("beach"));
    ben.maker.received("dan", askFor("cake"));
    await settle();
    ben.clock.now += 150_000;
    await finishOne();
    expect([ben.jobs.length, whys(ben)]).toEqual([1, ["made", "later"]]);
  });

  it("keeps 1 of 1,000 asks of one person running and 3 waiting", async () => {
    const { ben, finishOne } = await slowWorld();
    for (let n = 0; n < 1_000; n++) await ben.add(`p${n}`);
    for (let n = 0; n < 1_000; n++) ben.maker.received("dan", askFor(`p${n}`));
    await settle();
    const refused = whys(ben).filter((why) => why === "later").length;
    for (let n = 0; n < 6; n++) await finishOne();
    expect({ refused, jobs: ben.jobs.length }).toEqual({ refused: 996, jobs: 4 });
  });

  it("makes 60 an hour for one person, and still works for another", async () => {
    const ben = await world();
    for (let n = 0; n < 62; n++) await ben.add(`p${n}`);
    for (let n = 0; n < 61; n++) {
      ben.maker.received("dan", askFor(`p${n}`));
      await settle();
    }
    ben.maker.received("eva", askFor("p60"));
    await settle();
    ben.clock.now += HOUR;
    ben.maker.received("dan", askFor("p61"));
    await settle();
    expect({ jobs: ben.jobs.length, last: whys(ben).slice(59) }).toEqual({
      jobs: 62,
      last: ["made", "later", "made", "made"],
    });
  });
});

describe("the crash note", () => {
  it("is on disk while the phone converts, and gone after", async () => {
    const { ben, finishOne } = await slowWorld();
    ben.maker.received("dan", askFor("beach"));
    await settle();
    const during = String(ben.fs.readFileSync(NOTE, "utf8"));
    await finishOne();
    const after = String(ben.fs.readFileSync(NOTE, "utf8"));
    expect([during.includes("beach"), after.includes("beach")]).toEqual([true, false]);
  });

  /** The app ends in the middle of the beach photo this many times, and then converts well. */
  async function endedMidway(options: { times: number }) {
    const { ben } = await slowWorld();
    await ben.add("cake");
    for (let start = 0; start < options.times; start++) {
      createFormatMaker(ben.deps).received("dan", askFor("beach"));
      await settle();
    }
    ben.deps.convert = (job) => {
      ben.fs.writeFileSync(job.out, CONVERTED);
      return Promise.resolve("made");
    };
    async function ask(photo: string): Promise<string | undefined> {
      createFormatMaker(ben.deps).received("dan", askFor(photo));
      await settle();
      return whys(ben).at(-1);
    }
    return { ben, ask };
  }

  it("found once means nothing yet: the app may just have been closed", async () => {
    const { ask } = await endedMidway({ times: 1 });
    expect(await ask("beach")).toBe("made");
  });

  it("found twice means cannot for that photo, also after more starts", async () => {
    const { ask } = await endedMidway({ times: 2 });
    expect([await ask("cake"), await ask("beach"), await ask("beach")]).toEqual([
      "made",
      "cannot",
      "cannot",
    ]);
  });

  it("that names three photos stops converting for others, not for this phone's own page", async () => {
    async function askAfterCrashes(crashing: readonly string[]) {
      const { ben } = await slowWorld();
      const cake = await ben.add("cake");
      for (const id of crashing) await ben.add(id);
      for (const id of crashing.flatMap((name) => [name, name])) {
        createFormatMaker(ben.deps).received("dan", askFor(id));
        await settle();
      }
      ben.deps.convert = (job) => {
        ben.fs.writeFileSync(job.out, CONVERTED);
        return Promise.resolve("made");
      };
      const again = createFormatMaker(ben.deps);
      again.received("dan", askFor("cake"));
      await settle();
      const own = await again.makeHere(cake);
      return [whys(ben).at(-1), typeof own === "string" ? own : own.path];
    }
    const path = "/made/cake/1.jpg";
    expect(await askAfterCrashes(["one", "two"])).toEqual(["made", path]);
    expect(await askAfterCrashes(["one", "two", "three"])).toEqual(["later", path]);
  });

  it("that cannot be taken back costs neither the JPEG nor the next try", async () => {
    const ben = await world();
    const { renameSync } = ben.fs;
    ben.deps.convert = (job) => {
      ben.fs.writeFileSync(job.out, CONVERTED);
      ben.fs.renameSync = (from, to) => {
        if (to === NOTE) throw new Error("disk full");
        renameSync(from, to);
      };
      return Promise.resolve("made");
    };
    const maker = createFormatMaker(ben.deps);
    maker.received("dan", askFor("beach"));
    await settle();
    expect(whys(ben)).toEqual(["made"]);
  });

  it("that cannot be written stops the conversion", async () => {
    const ben = await world();
    const { renameSync } = ben.fs;
    ben.fs.renameSync = (from, to) => {
      if (to === NOTE) throw new Error("disk full");
      renameSync(from, to);
    };
    ben.maker.received("dan", askFor("beach"));
    await settle();
    expect([whys(ben), ben.jobs]).toEqual([["later"], []]);
  });

  it("comes with a clean work folder at the start", async () => {
    const { ben } = await slowWorld();
    ben.maker.received("dan", askFor("beach"));
    await settle();
    createFormatMaker(ben.deps);
    expect(ben.fs.readdirSync("/cache/work")).toEqual([]);
  });
});

it("empties the cache but for the file that is being sent", async () => {
  const ben = await world();
  await ben.add("cake");
  ben.maker.received("dan", askFor("beach"));
  ben.maker.received("dan", askFor("cake"));
  await settle();
  ben.clock.now += 10_000;
  ben.own.sentLately.add("/made/cake/1.jpg");
  const freed = await ben.maker.emptyCache();
  expect({
    freed,
    left: ben.maker.cacheBytes(),
    sent: await ben.own.has("/made/cake/1.jpg"),
  }).toEqual({
    freed: CONVERTED.length,
    left: CONVERTED.length,
    sent: true,
  });
});
