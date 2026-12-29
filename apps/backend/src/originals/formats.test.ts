import { VirtualClock } from "@mantaq/core";
import { describe, expect, it } from "vite-plus/test";
import { inspectPhoto } from "@justus/core";
import {
  clap,
  gridItem,
  heic,
  photoItem,
  type TestItem,
} from "../../../../packages/core/src/photos/inspect/testing-heic.ts";
import {
  ascii,
  countedFile,
  joined,
  jpeg,
  type Size,
  u32,
} from "../../../../packages/core/src/photos/inspect/testing-photo.ts";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world.ts";
import type { StreamedMedia } from "../lazy-media.ts";
import type { ConvertAnswer, ConvertJob } from "./convert-port.ts";
import { createFormats, type FormatsPort, MAX_KEPT, type OpenShownOptions } from "./formats.ts";
import type { OriginalRef } from "./open-original.ts";

const SMALL = { width: 64, height: 48 };
const BEACH = heic({ items: [photoItem(1, SMALL)] });
const JPEG = jpeg(SMALL);
const NOTE = "/data/convert-crash-1.json";
const WORK = "/cache/converting";

type Convert = (job: ConvertJob) => Promise<ConvertAnswer>;

/** One phone whose page draws no HEIC, with originals that are here. */
async function phone() {
  const fs = createFakeFiles();
  const hub = createFakeHub();
  const drive = await createFakeDriveStore({ hub, node: addFakeNode(hub) }).openOwn("ada");
  const jobs: ConvertJob[] = [];
  const told: string[] = [];
  const fetched: string[] = [];
  function made(job: ConvertJob): Promise<ConvertAnswer> {
    fs.writeFileSync(job.out, JPEG);
    return Promise.resolve("made");
  }
  const world = { convert: made as Convert };
  const port: FormatsPort = {
    fs,
    clock: VirtualClock(),
    storageDir: "/data",
    cacheDir: "/cache",
    appVersion: "1",
    convert(job) {
      jobs.push(job);
      return world.convert(job);
    },
    hasRoom: () => true,
    onCannotShow: ({ id }) => told.push(id),
  };
  function start(change: Partial<FormatsPort> = {}) {
    const formats = createFormats({ ...port, ...change });
    formats.setShown(["jpeg", "png", "webp"]);
    async function open(photo: OriginalRef, options: Partial<OpenShownOptions> = {}) {
      const media = await formats
        .open(photo, {
          isWanted: () => true,
          isCleared: () => false,
          isListed: () => true,
          openOriginal() {
            fetched.push(photo.id);
            return Promise.resolve(ORIGINAL);
          },
          ...options,
        })
        .catch(() => undefined);
      return media?.mime ?? (media && "original");
    }
    return { formats, open };
  }
  async function add(id: string, bytes: Uint8Array = BEACH): Promise<OriginalRef> {
    const path = `/photos/${id}.heic`;
    await drive.put(path, bytes);
    const inspected = await inspectPhoto(countedFile(bytes).read, { size: bytes.length });
    const facts = inspected.ok
      ? inspected.facts
      : ({ v: 1, format: "heic", bytes: bytes.length, hdr: "no", ...SMALL } as const);
    return { folderId: "summer", id, drive, path, facts: { ...facts, format: "heic" } };
  }
  const jpegsHere = () => fs.readdirSync(WORK).length;
  return { fs, jobs, told, fetched, world, made, start, add, jpegsHere };
}

const ORIGINAL: StreamedMedia = { size: 1, stream: () => Promise.reject(new Error("unread")) };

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

describe("a photo the page cannot draw", () => {
  it("is fetched, and shown as a JPEG this phone makes", async () => {
    const ada = await phone();
    const { open } = ada.start();
    expect(await open(await ada.add("beach"))).toBe("image/jpeg");
    expect([ada.fetched, ada.jobs.length, ada.told]).toEqual([["beach"], 1, []]);
    expect(ada.jpegsHere()).toBe(1);
  });

  it("is not made again when it is opened again, until the app starts again", async () => {
    const ada = await phone();
    const beach = await ada.add("beach");
    const { open } = ada.start();
    await open(beach);
    expect([await open(beach), ada.jobs.length]).toEqual(["image/jpeg", 1]);
    const again = ada.start();
    expect(ada.jpegsHere()).toBe(0);
    expect([await again.open(beach), ada.jobs.length]).toEqual(["image/jpeg", 2]);
  });

  it("is made again when the system emptied the cache meanwhile", async () => {
    const ada = await phone();
    const beach = await ada.add("beach");
    const { open } = ada.start();
    await open(beach);
    ada.fs.rmSync(WORK, { recursive: true, force: true });
    expect([await open(beach), ada.jobs.length, ada.told]).toEqual(["image/jpeg", 2, []]);
  });

  it("takes little space: the JPEGs used longest ago go, and those of an album that is forgotten", async () => {
    const ada = await phone();
    const { formats, open } = ada.start();
    for (let at = 0; at < MAX_KEPT + 3; at++) await open(await ada.add(`photo${at}`));
    expect(ada.jpegsHere()).toBe(MAX_KEPT);
    formats.forgetAlbum("winter");
    expect(ada.jpegsHere()).toBe(MAX_KEPT);
    formats.forgetAlbum("summer");
    expect(ada.jpegsHere()).toBe(0);
  });

  it("leaves no JPEG when it was deleted meanwhile", async () => {
    const ada = await phone();
    const { open } = ada.start();
    expect(await open(await ada.add("beach"), { isListed: () => false })).toBeUndefined();
    expect(ada.jpegsHere()).toBe(0);
  });

  it("is not converted when it was closed before its turn", async () => {
    const ada = await phone();
    const { open } = ada.start();
    expect(await open(await ada.add("beach"), { isWanted: () => false })).toBeUndefined();
    expect([ada.jobs, ada.told]).toEqual([[], []]);
  });

  it("waits while another one is converted", async () => {
    const ada = await phone();
    let finish = (): void => {};
    ada.world.convert = async (job) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return ada.made(job);
    };
    const { open } = ada.start();
    const photos = [await ada.add("beach"), await ada.add("cake")];
    const opened = photos.map((photo) => open(photo));
    await settle();
    expect(ada.jobs).toHaveLength(1);
    finish();
    await settle();
    expect(ada.jobs).toHaveLength(2);
    finish();
    expect(await Promise.all(opened)).toEqual(["image/jpeg", "image/jpeg"]);
  });
});

it("shows the original itself when the page draws it, and waits for the page to tell only about HEIC", async () => {
  const ada = await phone();
  const { formats, open } = ada.start();
  const beach = await ada.add("beach");
  expect(await open({ ...beach, facts: { ...beach.facts, format: "jpeg" } })).toBe("original");
  formats.setShown(["jpeg", "heic"]);
  expect([await open(beach), formats.cannotShow(beach), ada.jobs]).toEqual(["original", false, []]);
});

describe("a phone that cannot make the JPEG", () => {
  it("fetches the original and tells the page, once for each time it is opened", async () => {
    const ada = await phone();
    ada.world.convert = () => Promise.resolve("cannot");
    const beach = await ada.add("beach");
    const { formats, open } = ada.start();
    expect([formats.cannotShow(beach), await open(beach)]).toEqual([false, undefined]);
    expect([formats.cannotShow(beach), ada.told]).toEqual([true, ["beach"]]);
    await open(beach);
    expect([ada.jobs.length, ada.told]).toEqual([1, ["beach", "beach"]]);
    expect(ada.jpegsHere()).toBe(0);
  });

  it("tries again next time when it was only short of memory or space", async () => {
    const ada = await phone();
    ada.world.convert = () => Promise.resolve("later");
    const beach = await ada.add("beach");
    const { formats, open } = ada.start();
    expect([await open(beach), ada.told]).toEqual([undefined, ["beach"]]);
    ada.world.convert = ada.made;
    expect([formats.cannotShow(beach), await open(beach)]).toEqual([false, "image/jpeg"]);
    const full = ada.start({ hasRoom: () => false });
    expect([await full.open(beach), full.formats.cannotShow(beach)]).toEqual([undefined, false]);
  });

  it("knows it before the first photo when it has no converter, as a computer", async () => {
    const ada = await phone();
    const { formats, open } = ada.start({ convert: undefined });
    const beach = await ada.add("beach");
    expect(formats.cannotShow(beach)).toBe(true);
    expect([await open(beach), ada.fetched, ada.told]).toEqual([undefined, ["beach"], ["beach"]]);
  });

  it("does not fetch a cleared original again for it", async () => {
    const ada = await phone();
    const beach = await ada.add("beach");
    const cleared = { isCleared: () => true };
    const { open } = ada.start({ convert: undefined });
    expect([await open(beach, cleared), ada.fetched, ada.told]).toEqual([undefined, [], ["beach"]]);
    expect([await ada.start().open(beach, cleared), ada.fetched]).toEqual([
      "image/jpeg",
      ["beach"],
    ]);
  });

  it("counts an answer of made without a file as cannot", async () => {
    const ada = await phone();
    ada.world.convert = () => Promise.resolve("made");
    const beach = await ada.add("beach");
    const { formats, open } = ada.start();
    expect([await open(beach), formats.cannotShow(beach)]).toEqual([undefined, true]);
  });
});

describe("what is not given to the converter", () => {
  it.each([
    ["an iPhone", { width: 8064, height: 6048 }],
    ["a Samsung", { width: 8160, height: 6120 }],
    ["a wide panorama, with more behind its edges,", { width: 13_000, height: 3900 }],
  ])("a HEIC of %s with 50 megapixels in tiles is", async (_name, shown) => {
    const ada = await phone();
    const photo = await ada.add("beach", tiledHeic({ tile: { width: 512, height: 512 }, shown }));
    expect(await ada.start().open(photo)).toBe("image/jpeg");
  });

  const large = { width: 15_000, height: 15_000 };
  it.each([
    ["a photo over 52 megapixels", jpeg({ width: 10_000, height: 5_201 })],
    ["a large photo behind a crop", heic({ items: [cropped(photoItem(1, large), SMALL)] })],
    ["a large photo behind a grid", tiledHeic({ tile: large, shown: SMALL, whole: SMALL })],
    ["a video", joined(u32(20), ascii("ftypisom"), u32(0), ascii("mp42"))],
  ])("%s, whatever its record says", async (_name, bytes) => {
    const ada = await phone();
    const photo = await ada.add("wall", bytes);
    const { open } = ada.start();
    expect(await open({ ...photo, facts: { ...photo.facts, ...SMALL } })).toBeUndefined();
    expect([ada.jobs, ada.told]).toEqual([[], ["wall"]]);
  });

  it("a file whose size is not the one in its record", async () => {
    const ada = await phone();
    const photo = await ada.add("cut");
    const facts = { ...photo.facts, bytes: photo.facts.bytes + 1 };
    expect(await ada.start().open({ ...photo, facts })).toBeUndefined();
    expect(ada.jobs).toEqual([]);
  });
});

describe("the crash note", () => {
  /** The app ends in the middle of the beach photo this many times, and then converts well. */
  async function endedMidway(options: { times: number }) {
    const ada = await phone();
    const beach = await ada.add("beach");
    ada.world.convert = () => new Promise(() => {});
    for (let at = 0; at < options.times; at++) {
      void ada.start().open(beach);
      await settle();
    }
    const during = String(ada.fs.readFileSync(NOTE, "utf8"));
    ada.world.convert = ada.made;
    return { ada, beach, during };
  }

  it("is on disk while the phone converts, and gone after", async () => {
    const { ada, beach, during } = await endedMidway({ times: 1 });
    expect(await ada.start().open(beach)).toBe("image/jpeg");
    const after = String(ada.fs.readFileSync(NOTE, "utf8"));
    expect([during.includes("beach"), after.includes("beach")]).toEqual([true, false]);
  });

  it("found twice means cannot for that photo, until the app is updated", async () => {
    const { ada, beach } = await endedMidway({ times: 2 });
    const { open } = ada.start();
    expect([await open(beach), await open(await ada.add("cake"))]).toEqual([
      undefined,
      "image/jpeg",
    ]);
    expect(await ada.start({ appVersion: "2" }).open(beach)).toBe("image/jpeg");
    expect(ada.fs.existsSync(NOTE)).toBe(false);
  });

  it("that cannot be written stops the conversion", async () => {
    const ada = await phone();
    const { renameSync } = ada.fs;
    ada.fs.renameSync = (from, to) => {
      if (to === NOTE) throw new Error("disk full");
      renameSync(from, to);
    };
    expect(await ada.start().open(await ada.add("beach"))).toBeUndefined();
    expect(ada.jobs).toEqual([]);
  });

  it("that cannot be taken back costs neither the JPEG nor the next photo", async () => {
    const ada = await phone();
    const { renameSync } = ada.fs;
    ada.world.convert = (job) => {
      ada.fs.renameSync = (from, to) => {
        if (to === NOTE) throw new Error("disk full");
        renameSync(from, to);
      };
      return ada.made(job);
    };
    const { open } = ada.start();
    expect(await open(await ada.add("beach"))).toBe("image/jpeg");
    ada.fs.renameSync = renameSync;
    expect(await open(await ada.add("cake"))).toBe("image/jpeg");
  });
});

/** Lets everything that waits for no timer finish. */
async function settle(): Promise<void> {
  for (let round = 0; round < 60; round++) await new Promise((resolve) => setImmediate(resolve));
}
