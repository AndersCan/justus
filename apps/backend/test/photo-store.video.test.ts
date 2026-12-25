import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStoreDeps } from "../src/photo-store.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import type { VideoRequest } from "../src/video/add-video-files.ts";
import { fakeStoreDeps, restarted, type FakeStoreDeps } from "./fakes/fake-store-deps.ts";

const FIXTURES = fileURLToPath(new URL("../../../packages/core/fixtures/video/", import.meta.url));
const CLEAN = readFileSync(join(FIXTURES, "clean.mp4"));
const WITH_LOCATION = readFileSync(join(FIXTURES, "udta-location.mp4"));
const POSTER = Buffer.concat([Buffer.from("ffd8ff", "hex"), Buffer.alloc(320, 0x61)]);
const SHA256 = createHash("sha256").update("the picked file").digest("hex");
const OTHER_SHA256 = createHash("sha256").update("another picked file").digest("hex");

type Store = ReturnType<typeof createPhotoStore>;

interface Phone {
  deps: FakeStoreDeps;
  store: Store;
}

async function start(deps: FakeStoreDeps): Promise<Phone> {
  const store = createPhotoStore(deps);
  await store.ready();
  return { deps, store };
}

/** A phone with one album of its own, videos on. */
async function phoneWithAlbum(overrides: Partial<PhotoStoreDeps> = {}): Promise<Phone> {
  const phone = await start(fakeStoreDeps({ videoSwitch: "on", ...overrides }));
  const [failure] = await phone.store.createFolder("Trip");
  expect(failure).toBeNull();
  return phone;
}

/** Drives whose streamed video writes never finish while `stall.isOn`, as when the app is killed in one. */
function withStalledWrites(drives: DriveStore, stall: { isOn: boolean }): DriveStore {
  const stalled: DriveStore = Object.create(drives);
  stalled.openOwn = async (...args) => {
    const drive = await drives.openOwn(...args);
    const slow: typeof drive = Object.create(drive);
    slow.writeStream = (...file) => {
      const writer = drive.writeStream(...file);
      return stall.isOn && file[0].endsWith(".mp4")
        ? { ...writer, write: () => new Promise(() => {}) }
        : writer;
    };
    return slow;
  };
  return stalled;
}

interface Wanted extends Partial<Omit<VideoRequest, "source">> {
  bytes?: Uint8Array;
  posterBytes?: Uint8Array;
  sha256?: string;
  size?: number;
  encoder?: string;
}

/** Puts the two files in the cache folder, as the host does, and describes them. */
function requestOn(deps: FakeStoreDeps, wanted: Wanted = {}): VideoRequest {
  const { bytes = CLEAN, posterBytes = POSTER, sha256 = SHA256, size, encoder, ...rest } = wanted;
  const path = join(deps.cacheDir, "shrunk.mp4");
  const poster = join(deps.cacheDir, "shrunk.jpg");
  deps.fs.writeFileSync(path, bytes);
  deps.fs.writeFileSync(poster, posterBytes);
  const source = {
    name: " Beach.mov ",
    sha256,
    size: size ?? 9_000_000,
    takenAt: "2026-07-01",
    ...(encoder === undefined ? {} : { encoder }),
  };
  return { path, poster, quality: "default", source, ...rest };
}

/** Every photo, video and poster entry in every drive of this phone. */
function mediaOn(deps: FakeStoreDeps): string[] {
  const paths: string[] = [];
  for (const replica of deps.node.replicas.values()) {
    for (const path of replica.files.keys()) {
      if (path.startsWith("/photos/") || path.startsWith("/thumbs/")) {
        paths.push(path);
      }
    }
  }
  return paths.toSorted((a, b) => a.localeCompare(b));
}

/** Files the add must not leave: the two it was given, and the notes of adds under way. */
function leftOnDisk(deps: FakeStoreDeps): string[] {
  const notes = join(deps.storageDir, "video-adds");
  const names: string[] = deps.fs.readdirSync(deps.cacheDir).map(String);
  return [
    ...names.filter((name) => name.startsWith("shrunk")),
    ...(deps.fs.existsSync(notes) ? deps.fs.readdirSync(notes).map(String) : []),
  ];
}

interface Expected {
  code: string;
  /** Media already there before the refused add. */
  before?: string[];
}

function expectRefused(
  phone: Phone,
  result: Awaited<ReturnType<Store["addVideo"]>>,
  expected: Expected,
): void {
  expect(result[0]?.code).toBe(expected.code);
  expect(mediaOn(phone.deps)).toEqual(expected.before ?? []);
  expect(leftOnDisk(phone.deps)).toEqual([]);
}

describe("adding a video", () => {
  it("lists it with its record, poster and size, and stores the very bytes", async () => {
    const phone = await phoneWithAlbum();
    const [failure, added] = await phone.store.addVideo(requestOn(phone.deps));
    expect(failure).toBeNull();
    const record = { codec: "h264", quality: "default" };
    expect(added).toMatchObject({ name: "Beach.mov", size: CLEAN.length, video: record });
    expect(added?.thumbUrl).toContain("/photos/");

    const [listed, ...others] = await phone.store.list();
    expect(others).toEqual([]);
    expect(listed).toMatchObject({
      id: added?.id,
      mime: "video/mp4",
      sha256: SHA256,
      size: CLEAN.length,
      thumbUrl: added?.thumbUrl,
      url: added?.url,
      video: added?.video,
    });
    expect(listed?.video?.width).toBeGreaterThan(0);
    expect(listed?.video?.durationMs).toBeGreaterThan(0);

    const id = added?.id ?? "";
    expect(mediaOn(phone.deps)).toEqual([`/photos/${id}.mp4`, `/thumbs/${id}.jpg`]);
    const replica = phone.deps.node.replicas.get(added?.member.key ?? "");
    const stored = replica?.files.get(`/photos/${id}.mp4`);
    expect(CLEAN.equals(Buffer.from(stored?.bytes ?? []))).toBe(true);
    expect(POSTER.equals(Buffer.from(replica?.files.get(`/thumbs/${id}.jpg`)?.bytes ?? []))).toBe(
      true,
    );
    expect(leftOnDisk(phone.deps)).toEqual([]);
    await phone.store.close();
  });

  it("adds a copy a little larger than what the person picked, but no encode that is", async () => {
    const phone = await phoneWithAlbum();
    const wanted = { size: CLEAN.length - 1 };
    const encode = await phone.store.addVideo(
      requestOn(phone.deps, { ...wanted, encoder: "webcodecs-avc1.64001f" }),
    );
    expect(encode[0]?.code).toBe(PhotoError.VIDEO_LARGER_THAN_SOURCE);
    const copy = await phone.store.addVideo(requestOn(phone.deps, { ...wanted, encoder: "copy" }));
    expect(copy[1]).toMatchObject({ size: CLEAN.length });
    await phone.store.close();
  });

  it("does not list an entry whose video record cannot be read", async () => {
    const phone = await phoneWithAlbum();
    const [, added] = await phone.store.addVideo(requestOn(phone.deps));
    const replica = phone.deps.node.replicas.get(added?.member.key ?? "");
    const stored = replica?.files.get(`/photos/${added?.id}.mp4`);
    expect(await phone.store.list()).toHaveLength(1);
    Object.assign(stored?.metadata ?? {}, { video: { codec: "h264" } });
    expect(await phone.store.list()).toEqual([]);
    await phone.store.close();
  });
});

describe("a refused video leaves nothing behind", () => {
  const cases: Array<{ why: string; wanted: Wanted; code: string }> = [
    {
      why: "larger than what the person picked",
      wanted: { size: CLEAN.length - 1 },
      code: PhotoError.VIDEO_LARGER_THAN_SOURCE,
    },
    {
      why: "a file with a location in it",
      wanted: { bytes: WITH_LOCATION },
      code: PhotoError.UNSUPPORTED_FORMAT,
    },
    {
      why: "not a video at all",
      wanted: { bytes: Buffer.alloc(4_000, 0x20) },
      code: PhotoError.UNSUPPORTED_FORMAT,
    },
    {
      why: "cut off, with an index that points past its end",
      wanted: { bytes: CLEAN.subarray(0, CLEAN.length / 2) },
      code: PhotoError.VIDEO_DAMAGED,
    },
    {
      why: "a poster that is no JPEG",
      wanted: { posterBytes: Buffer.from("hello") },
      code: PhotoError.VIDEO_BAD_POSTER,
    },
    {
      why: "an unknown quality",
      wanted: { quality: "toString" },
      code: PhotoError.VIDEO_BAD_REQUEST,
    },
  ];
  it.each(cases)("$why", async ({ wanted, code }) => {
    const phone = await phoneWithAlbum();
    expectRefused(phone, await phone.store.addVideo(requestOn(phone.deps, wanted)), { code });
    await phone.store.close();
  });

  it("switched off", async () => {
    const phone = await phoneWithAlbum({ videoSwitch: "off" });
    const result = await phone.store.addVideo(requestOn(phone.deps));
    expectRefused(phone, result, { code: PhotoError.VIDEO_OFF });
    await phone.store.close();
  });

  it("too large, before a byte is read", async () => {
    const phone = await phoneWithAlbum();
    const request = requestOn(phone.deps, { size: 900_000_000 });
    const { statSync, lstatSync } = phone.deps.fs;
    const huge = { size: 1_200_000_001 };
    const grow = (stat: typeof statSync) => (path: string) =>
      path === request.path ? { ...stat(path), ...huge } : stat(path);
    Object.assign(phone.deps.fs, { statSync: grow(statSync), lstatSync: grow(lstatSync) });
    const result = await phone.store.addVideo(request);
    expectRefused(phone, result, { code: PhotoError.VIDEO_TOO_BIG });
    await phone.store.close();
  });

  it("no space on the disk", async () => {
    const phone = await phoneWithAlbum();
    const roomy = phone.deps.fs.statfsSync(phone.deps.storageDir);
    Object.assign(phone.deps.fs, { statfsSync: () => ({ ...roomy, bavail: 10 }) });
    const result = await phone.store.addVideo(requestOn(phone.deps));
    expectRefused(phone, result, { code: PhotoError.VIDEO_NO_SPACE });
    await phone.store.close();
  });

  it("in an album this phone may only look at", async () => {
    const phone = await start(fakeStoreDeps({ videoSwitch: "on" }));
    const [, joined] = await phone.store.join("0123456789abcdef".repeat(4));
    expect(joined).toBeTruthy();
    const { folders } = await phone.store.folders();
    const folderId = folders.find((folder) => folder.role === "reader")?.id;
    expect(folderId).toBeDefined();
    const result = await phone.store.addVideo(requestOn(phone.deps, { folderId }));
    expectRefused(phone, result, { code: PhotoError.NOT_A_MEMBER });
    await phone.store.close();
  });

  it("in an album that has been handed over", async () => {
    const first = await phoneWithAlbum();
    await first.store.close();
    const stateFile = join(first.deps.storageDir, "justus.json");
    const state = JSON.parse(String(first.deps.fs.readFileSync(stateFile, "utf8")));
    const to = { key: "ab".repeat(32), identity: "cd".repeat(32), name: "Ben" };
    state.folders[0].handover = { to, at: Date.now(), written: true, chains: {} };
    first.deps.fs.writeFileSync(stateFile, JSON.stringify(state));
    const phone = await start(restarted(first.deps));
    const result = await phone.store.addVideo(requestOn(phone.deps));
    expectRefused(phone, result, { code: PhotoError.HANDOVER_REFUSED });
    await phone.store.close();
  });

  it("the same picked file again, also after a restart, and also at the same moment", async () => {
    const first = await phoneWithAlbum();
    const both = await Promise.all([
      first.store.addVideo(requestOn(first.deps)),
      first.store.addVideo(requestOn(first.deps)),
    ]);
    const codes = both.map(([failure]) => failure?.code);
    expect(codes).toContain(undefined);
    expect(codes).toContain(PhotoError.VIDEO_DUPLICATE);
    const before = mediaOn(first.deps);
    expect(before).toHaveLength(2);
    const again = await first.store.addVideo(requestOn(first.deps));
    expectRefused(first, again, { code: PhotoError.VIDEO_DUPLICATE, before });
    await first.store.close();

    const phone = await start(restarted(first.deps));
    const result = await phone.store.addVideo(requestOn(phone.deps));
    expectRefused(phone, result, { code: PhotoError.VIDEO_DUPLICATE, before });
    const other = await phone.store.addVideo(requestOn(phone.deps, { sha256: OTHER_SHA256 }));
    expect(other[0]).toBeNull();
    await phone.store.close();
  });
});

describe("an add that does not get to its end", () => {
  it("stops when it is cancelled while the file is being checked", async () => {
    const phone = await phoneWithAlbum();
    const { readSync } = phone.deps.fs;
    let reads = 0;
    const countReads = (...args: Parameters<typeof readSync>) => {
      reads += 1;
      if (reads === 2) {
        setImmediate(() => void phone.store.cancelAddVideo("job"));
      }
      return readSync(...args);
    };
    Object.assign(phone.deps.fs, { readSync: countReads });
    const result = await phone.store.addVideo(requestOn(phone.deps, { jobId: "job" }));
    expectRefused(phone, result, { code: PhotoError.REQUEST_CANCELLED });
    expect(reads, "reads after the cancel").toBeLessThan(5);
    expect(await phone.store.cancelAddVideo("job"), "nothing left to stop").toBe(false);
    await phone.store.close();
  });

  it("deletes the host's files when the album is not on this phone", async () => {
    const phone = await phoneWithAlbum();
    const request = requestOn(phone.deps, { folderId: "elsewhere" });
    const [failure] = await phone.store.addVideo(request);
    expect(failure?.code).toBe(PhotoError.NO_ACTIVE_FOLDER);
    expect([request.path, request.poster].filter((path) => phone.deps.fs.existsSync(path))).toEqual(
      [],
    );
    await phone.store.close();
  });

  it("leaves the album again when its cancel arrives just after it landed", async () => {
    const phone = await phoneWithAlbum();
    const [failure] = await phone.store.addVideo(requestOn(phone.deps, { jobId: "job" }));
    expect(failure).toBe(null);
    expect(await phone.store.cancelAddVideo("job")).toBe(true);
    expect(mediaOn(phone.deps)).toEqual([]);
    await phone.store.close();
  });

  it("is cleared at the next start when the app was killed before the video landed", async () => {
    const deps = fakeStoreDeps({ videoSwitch: "on" });
    const stall = { isOn: false };
    const killed = await start({ ...deps, drives: withStalledWrites(deps.drives, stall) });
    await killed.store.createFolder("Trip");
    const [, kept] = await killed.store.addVideo(requestOn(deps));
    const whole = mediaOn(deps);
    stall.isOn = true;
    void killed.store.addVideo(requestOn(deps, { sha256: OTHER_SHA256 }));
    await expect.poll(() => mediaOn(deps)).toHaveLength(3);
    // A poster no add of a video put there is not this clean-up's business.
    const files = deps.node.replicas.get(kept?.member.key ?? "")?.files;
    files?.set("/thumbs/older.jpg", { bytes: POSTER, metadata: {} });

    const phone = await start(restarted(deps));
    await expect.poll(() => mediaOn(deps)).toEqual([...whole, "/thumbs/older.jpg"].toSorted());
    await expect
      .poll(() => leftOnDisk(deps).filter((name) => !name.startsWith("shrunk")))
      .toEqual([]);
    expect((await phone.store.list()).map((photo) => photo.id)).toEqual([kept?.id]);
    const retried = await phone.store.addVideo(requestOn(deps, { sha256: OTHER_SHA256 }));
    expect(retried[0]).toBeNull();
    await phone.store.close();
  });
});

describe("copying a video to another album", () => {
  async function phoneWithTwoAlbums(overrides: Partial<PhotoStoreDeps> = {}) {
    const phone = await phoneWithAlbum(overrides);
    const [from] = (await phone.store.folders()).folders;
    const [failure, made] = await phone.store.createFolder("Family");
    if (failure || !from) throw failure ?? new Error("no album");
    return { phone, trip: from.id, family: made.folder.id };
  }

  it("takes its record, poster, name and date along, and is not copied twice", async () => {
    const { phone, trip, family } = await phoneWithTwoAlbums();
    const request = requestOn(phone.deps, { folderId: trip });
    request.source.takenAt = "2026-07-01T12:00:00";
    const [, video] = await phone.store.addVideo(request);
    const albums = { fromFolderId: trip, toFolderId: family };
    expect(await phone.store.copyTo(video?.id ?? "", albums)).toEqual([null, { copied: true }]);

    const all = await phone.store.list({ all: true });
    const [copy, ...others] = all.filter((photo) => photo.folderId === family);
    expect(others).toEqual([]);
    expect(copy).toMatchObject({
      name: "Beach.mov",
      mime: "video/mp4",
      takenAt: "2026-07-01T12:00:00",
      sha256: SHA256,
      size: CLEAN.length,
      video: video?.video,
      mine: true,
    });
    expect(copy?.thumbUrl).toContain(`/photos/${family}/`);
    const replica = phone.deps.node.replicas.get(copy?.member.key ?? "");
    const poster = replica?.files.get(`/thumbs/${copy?.id}.jpg`);
    const stored = replica?.files.get(`/photos/${copy?.id}.mp4`);
    expect(POSTER.equals(Buffer.from(poster?.bytes ?? []))).toBe(true);
    expect(CLEAN.equals(Buffer.from(stored?.bytes ?? []))).toBe(true);
    expect(leftOnDisk(phone.deps)).toEqual([]);

    expect(await phone.store.copyTo(video?.id ?? "", albums)).toEqual([null, { copied: false }]);
    const again = await phone.store.addVideo(requestOn(phone.deps, { folderId: family }));
    expect(again[0]?.code).toBe(PhotoError.VIDEO_DUPLICATE);
    await phone.store.close();
  });

  it("is cleared at the next start when the app was killed before the copy landed", async () => {
    const deps = fakeStoreDeps({ videoSwitch: "on" });
    const stall = { isOn: false };
    const { phone, trip, family } = await phoneWithTwoAlbums({
      ...deps,
      drives: withStalledWrites(deps.drives, stall),
    });
    const [, video] = await phone.store.addVideo(requestOn(phone.deps, { folderId: trip }));
    const before = mediaOn(phone.deps);
    expect(before).toHaveLength(2);
    stall.isOn = true;
    void phone.store.copyTo(video?.id ?? "", { fromFolderId: trip, toFolderId: family });
    // The poster is there, the video never comes.
    await expect.poll(() => mediaOn(phone.deps).length).toBe(3);

    const next = await start(restarted({ ...phone.deps, drives: deps.drives }));
    await expect.poll(() => mediaOn(next.deps)).toEqual(before);
    await expect.poll(() => leftOnDisk(next.deps)).toEqual([]);
    await next.store.close();
  });
});
