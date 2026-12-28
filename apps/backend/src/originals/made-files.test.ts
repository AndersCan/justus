import { beforeEach, describe, expect, it } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { createPhones, putPhoto, type TestDrive, testDrive } from "./format-testing.ts";
import { CACHE_BYTES, createMadeFiles, type MadeFiles } from "./made-files.ts";
import type { OriginalRef } from "./open-original.ts";

const MB = 1_000_000;
const files = { fs: createFakeFiles(), now: 0, isDownloadAll: false };
let drive: TestDrive;
let cache: MadeFiles;

function openCache(): MadeFiles {
  return createMadeFiles({
    fs: files.fs,
    dir: "/data",
    name: "made.json",
    isDownloadAll: () => files.isDownloadAll,
    now: () => files.now,
    driveOf: ({ driveKey }) => Promise.resolve(driveKey === drive.key ? drive : undefined),
  });
}

interface KeepTestOptions {
  n?: number;
  megabytes?: number;
  isForPage?: boolean;
}

/** Keeps a small file that counts as `megabytes`. */
async function keep(id: string, options: KeepTestOptions): Promise<OriginalRef> {
  const { n = 1, megabytes = 1, isForPage = false } = options;
  const path = `/made/${id}/${n}.jpg`;
  await drive.put(path, new Uint8Array(100));
  const photo = await putPhoto(drive, { id });
  files.now += 60_000;
  const file = { drive, path, bytes: megabytes * MB };
  await cache.keep(photo, { file, isOwn: true, isForPage });
  return photo;
}

async function madeHere(): Promise<string[]> {
  const paths: string[] = [];
  for await (const { path } of drive.list("/made")) if (await drive.has(path)) paths.push(path);
  return paths;
}

beforeEach(async () => {
  files.fs = createFakeFiles();
  files.now = 1_000_000;
  files.isDownloadAll = false;
  drive = testDrive(await createPhones().add().openOwn("summer"));
  cache = openCache();
});

describe("the files this phone's page shows", () => {
  it("are kept over any limit, and count apart when Empty leaves them", async () => {
    const ids = ["beach", "cake", "dog", "egg"];
    for (const id of ids) await keep(id, { megabytes: 90, isForPage: true });
    await keep("fish", { megabytes: 90 });
    expect(await madeHere()).toHaveLength(5);
    expect([cache.bytesKept("summer"), cache.bytes()]).toEqual([0, 450 * MB]);
    files.isDownloadAll = true;
    expect([cache.bytesKept("summer"), cache.bytes()]).toEqual([360 * MB, 90 * MB]);
  });

  it("include one that was made for another phone first, also after a restart", async () => {
    files.isDownloadAll = true;
    const beach = await keep("beach", {});
    await cache.find(beach, { isOwn: true });
    expect([await cache.isKept(beach), cache.bytesKept("summer")]).toEqual([false, 0]);
    await cache.find(beach);
    cache = openCache();
    expect([await cache.isKept(beach), cache.bytesKept("summer")]).toEqual([true, MB]);
    await keep("beach", { n: 2 });
    expect(cache.bytesKept("summer")).toBe(MB);
  });

  it.each([
    [true, ["/made/beach/1.jpg"]],
    [false, []],
  ])("are emptied only with Download all off: on is %s", async (isDownloadAll, left) => {
    await keep("beach", { isForPage: true });
    await keep("cake", {});
    files.isDownloadAll = isDownloadAll;
    await cache.empty();
    expect(await madeHere()).toEqual(left);
  });
});

describe("the 200 MB of photos converted for other phones", () => {
  it("deletes the one that was not used for the longest time", async () => {
    const beach = await keep("beach", { megabytes: 90 });
    await keep("cake", { megabytes: 90 });
    files.now += 1;
    await cache.find(beach, { isOwn: true });
    await keep("dog", { megabytes: 90 });
    expect({ here: await madeHere(), bytes: cache.bytes() }).toEqual({
      here: ["/made/beach/1.jpg", "/made/dog/1.jpg"],
      bytes: 180 * MB,
    });
  });

  it("skips one that was just sent, and takes the next", async () => {
    await keep("beach", { megabytes: 90 });
    await keep("cake", { megabytes: 90 });
    drive.sentLately.add("/made/beach/1.jpg");
    await keep("dog", { megabytes: 90 });
    expect(await madeHere()).toEqual(["/made/beach/1.jpg", "/made/dog/1.jpg"]);
  });

  it("never deletes the file it was just given", async () => {
    await keep("beach", { megabytes: CACHE_BYTES / MB + 1 });
    expect(await madeHere()).toEqual(["/made/beach/1.jpg"]);
  });

  it("keeps one file for each photo, the newest", async () => {
    await keep("beach", { n: 1 });
    const beach = await keep("beach", { n: 2 });
    const found = await cache.find(beach, { isOwn: true });
    expect({ here: await madeHere(), found: found?.path, bytes: cache.bytes() }).toEqual({
      here: ["/made/beach/2.jpg"],
      found: "/made/beach/2.jpg",
      bytes: MB,
    });
  });
});

describe("emptying it", () => {
  it("leaves a file that is being sent, and says what it freed", async () => {
    await keep("beach", {});
    await keep("cake", {});
    drive.sentLately.add("/made/cake/1.jpg");
    const freed = await cache.empty();
    expect({ freed, here: await madeHere() }).toEqual({ freed: 100, here: ["/made/cake/1.jpg"] });
  });

  it("leaves a file another phone was told to fetch, for 10 seconds", async () => {
    await keep("beach", {});
    cache.offered({ drive, path: "/made/beach/1.jpg", bytes: MB });
    files.now += 9_999;
    const early = await cache.empty();
    files.now += 1;
    expect([early, await cache.empty()]).toEqual([0, 100]);
  });

  it("leaves a file that is being read", async () => {
    await keep("beach", {});
    drive.clearWhenIdle = () => Promise.resolve("busy");
    expect([await cache.empty(), await madeHere()]).toEqual([0, ["/made/beach/1.jpg"]]);
  });

  it("goes on after a file that cannot be deleted", async () => {
    await keep("beach", {});
    await keep("cake", {});
    const { clearWhenIdle } = drive;
    drive.clearWhenIdle = (path, options) =>
      path.includes("beach") ? Promise.reject(new Error("disk")) : clearWhenIdle(path, options);
    expect([await cache.empty(), await madeHere()]).toEqual([100, ["/made/beach/1.jpg"]]);
  });
});

it("knows its files after a restart", async () => {
  const beach = await keep("beach", {});
  cache = openCache();
  const found = await cache.find(beach, { isOwn: true });
  expect({ path: found?.path, bytes: cache.bytes() }).toEqual({
    path: "/made/beach/1.jpg",
    bytes: MB,
  });
});

it("does not find a file whose bytes are gone", async () => {
  const beach = await keep("beach", {});
  await drive.clear("/made/beach/1.jpg");
  expect(await cache.find(beach)).toBeUndefined();
});
