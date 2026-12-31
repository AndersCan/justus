/**
 * An album this phone keeps in full fetches every photo and video of it by
 * itself, one pass per listing, and only as the network allows. Phones share
 * one hub on the checked fakes.
 */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { DownloadProgress } from "../../../packages/core/src/photos/types.ts";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import type { VideoRequest } from "../src/video/add-video-files.ts";
import { createFakeHub, type FakeHub } from "./fakes/fake-world.ts";
import {
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
  type FakeStoreDeps,
} from "./fakes/fake-store-deps.ts";

const CLEAN = readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/clean.mp4", import.meta.url)),
);
const POSTER = Buffer.concat([Buffer.from("ffd8ff", "hex"), Buffer.alloc(320, 0x61)]);

type Store = ReturnType<typeof createPhotoStore>;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A video request for the adder's cache folder, as the host stages it. */
function videoRequest(deps: FakeStoreDeps, folderId: string): VideoRequest {
  const path = join(deps.cacheDir, "shrunk.mp4");
  const poster = join(deps.cacheDir, "shrunk.jpg");
  deps.fs.writeFileSync(path, CLEAN);
  deps.fs.writeFileSync(poster, POSTER);
  const source = {
    name: "Beach.mov",
    sha256: "ab".repeat(32),
    size: 9_000_000,
    takenAt: "2026-07-01",
  };
  return { path, poster, folderId, quality: "default", source };
}

/** Lists the active album again and again until `done` holds or the budget runs out. */
async function listUntil(
  store: Store,
  done: (photos: Awaited<ReturnType<Store["list"]>>) => boolean,
  ms = 4_000,
) {
  let photos = await store.list({ all: true });
  for (let waited = 0; waited < ms && !done(photos); waited += 20) {
    await sleep(20);
    photos = await store.list({ all: true });
  }
  return photos;
}

/** Lists `times` times, so every pass gets its chance to run. */
async function listTimes(store: Store, times: number) {
  let photos: Awaited<ReturnType<Store["list"]>> = [];
  for (let i = 0; i < times; i += 1) {
    photos = await store.list({ all: true });
    await sleep(20);
  }
  return photos;
}

const hereOf = (photos: Awaited<ReturnType<Store["list"]>>) =>
  photos
    .filter((photo) => photo.holders?.here)
    .map((photo) => photo.name)
    .sort();

async function summaryOf(store: Store, folderId: string) {
  const { folders } = await store.folders();
  return folders.find((f) => f.id === folderId);
}

interface Pair {
  hub: FakeHub;
  admin: FakeStoreDeps;
  adminStore: Store;
  joiner: FakeStoreDeps;
  joinerStore: Store;
  folderId: string;
  joinerFolderId: string;
}

/** Ada's album holds one photo and one video; Ben joins it as a member. */
async function albumWithBen(): Promise<Pair> {
  const hub = createFakeHub();
  const admin = fakeStoreDeps({ hub, deviceName: "Ada" });
  const joiner = fakeStoreDeps({ hub, deviceName: "Ben" });
  const adminStore = createPhotoStore(admin);
  const joinerStore = createPhotoStore(joiner);
  await adminStore.ready();
  await joinerStore.ready();

  const [createError, created] = await adminStore.createFolder("Trip");
  expect(createError).toBeNull();
  const { id: folderId, shareKey } = created!.folder;
  expect((await adminStore.setActive(folderId))[0]).toBeNull();
  expect((await adminStore.addBytes("a.jpg", new Uint8Array([1, 2, 3])))[0]).toBeNull();
  const [videoError] = await adminStore.addVideo(videoRequest(admin, folderId));
  expect(videoError).toBeNull();

  const driveKey = await joinThroughAsk(adminStore, folderId, joinerStore, shareKey);
  expect(driveKey).not.toBe("");
  const joinerFolderId = (await joinerStore.folders()).folders.find(
    (f) => f.shareKey === shareKey,
  )!.id;
  expect((await joinerStore.setActive(joinerFolderId))[0]).toBeNull();
  return { hub, admin, adminStore, joiner, joinerStore, folderId, joinerFolderId };
}

/** Ben's view of the two media: the photo and the video are both listed. */
function bothHere(photos: Awaited<ReturnType<Store["list"]>>): boolean {
  const media = photos.filter((p) => p.name === "a.jpg" || p.video);
  return media.length === 2 && media.every((p) => p.holders?.here === true);
}

describe("keep the album in full", () => {
  it("on, on a fixed network: the other phone's photo and video come here", async () => {
    const pair = await albumWithBen();
    const before = await pair.joinerStore.list({ all: true });
    expect(before.map((p) => p.holders?.here === true)).not.toContain(true);

    expect(
      (
        await pair.joinerStore.setKeepAll({
          folderId: pair.joinerFolderId,
          isOn: true,
          mobileData: false,
        })
      )[0],
    ).toBeNull();
    expect((await pair.joinerStore.setNetwork({ mobileData: false }))[0]).toBeNull();
    const after = await listUntil(pair.joinerStore, bothHere);
    expect(hereOf(after)).toEqual(["Beach.mov", "a.jpg"]);
    await pair.joinerStore.close();
    await pair.adminStore.close();
  });

  it("says what comes and how much of it is here", async () => {
    const pair = await albumWithBen();
    const { joinerStore, joinerFolderId: folderId } = pair;
    const pushed: DownloadProgress[] = [];
    pair.joiner.onProgress = (progress) => pushed.push(progress);
    await joinerStore.setKeepAll({ folderId, isOn: true, mobileData: false });
    await joinerStore.setNetwork({ mobileData: false });
    const photos = await listUntil(joinerStore, bothHere);
    const idOf = (name: string) => photos.find((photo) => photo.name === name)?.id;
    expect(pushed[0]).toEqual({
      folderId,
      photoId: idOf("a.jpg"),
      bytesHere: 3,
      bytes: 3,
      next: [idOf("Beach.mov")],
    });
    await joinerStore.close();
    await pair.adminStore.close();
  });

  it("off, never turned on: after listing a few times only previews come", async () => {
    const pair = await albumWithBen();
    expect((await pair.joinerStore.setNetwork({ mobileData: false }))[0]).toBeNull();
    const photos = await listTimes(pair.joinerStore, 5);
    expect(photos.length).toBe(2);
    expect(photos.some((p) => p.holders?.here === true)).toBe(false);
    expect((await summaryOf(pair.joinerStore, pair.joinerFolderId))?.keepAll).toBeUndefined();
    await pair.joinerStore.close();
    await pair.adminStore.close();
  });

  it("WiFi only: nothing comes on mobile data and the album says why; on WiFi it comes", async () => {
    const pair = await albumWithBen();
    const { joinerStore, joinerFolderId } = pair;
    expect(
      (
        await joinerStore.setKeepAll({ folderId: joinerFolderId, isOn: true, mobileData: false })
      )[0],
    ).toBeNull();
    expect((await joinerStore.setNetwork({ mobileData: true }))[0]).toBeNull();
    await listTimes(joinerStore, 5);
    const paused = await summaryOf(joinerStore, joinerFolderId);
    expect(paused?.keepAll).toEqual({ mobileData: false, paused: "mobileData" });
    expect((await joinerStore.list({ all: true })).some((p) => p.holders?.here === true)).toBe(
      false,
    );

    const causes: string[] = [];
    pair.joiner.onChanged = ({ cause }) => void causes.push(cause);
    expect((await joinerStore.setNetwork({ mobileData: false }))[0]).toBeNull();
    const after = await listUntil(joinerStore, bothHere);
    expect(bothHere(after)).toBe(true);
    expect((await summaryOf(joinerStore, joinerFolderId))?.keepAll).toEqual({ mobileData: false });
    // First that the network changed. Then, before a file is here, that the album does not wait any more.
    expect(causes.slice(0, 3)).toEqual(["holders", "enroll", "holders"]);
    await joinerStore.close();
    await pair.adminStore.close();
  });

  it("also on mobile data: everything comes", async () => {
    const pair = await albumWithBen();
    const { joinerStore, joinerFolderId } = pair;
    expect(
      (await joinerStore.setKeepAll({ folderId: joinerFolderId, isOn: true, mobileData: true }))[0],
    ).toBeNull();
    expect((await joinerStore.setNetwork({ mobileData: true }))[0]).toBeNull();
    const after = await listUntil(joinerStore, bothHere);
    expect(bothHere(after)).toBe(true);
    expect((await summaryOf(joinerStore, joinerFolderId))?.keepAll?.paused).toBeUndefined();
    await joinerStore.close();
    await pair.adminStore.close();
  });

  it("on with no setNetwork call: nothing fetched, no paused", async () => {
    const pair = await albumWithBen();
    const { joinerStore, joinerFolderId } = pair;
    expect(
      (
        await joinerStore.setKeepAll({ folderId: joinerFolderId, isOn: true, mobileData: false })
      )[0],
    ).toBeNull();
    await listTimes(joinerStore, 5);
    expect((await joinerStore.list({ all: true })).some((p) => p.holders?.here === true)).toBe(
      false,
    );
    expect((await summaryOf(joinerStore, joinerFolderId))?.keepAll?.paused).toBeUndefined();
    await joinerStore.close();
    await pair.adminStore.close();
  });

  it("the setting survives a restart; turning it off drops keepAll and keeps the photos here", async () => {
    const pair = await albumWithBen();
    const { joinerStore, joinerFolderId } = pair;
    expect(
      (
        await joinerStore.setKeepAll({ folderId: joinerFolderId, isOn: true, mobileData: false })
      )[0],
    ).toBeNull();
    expect((await joinerStore.setNetwork({ mobileData: false }))[0]).toBeNull();
    expect(bothHere(await listUntil(joinerStore, bothHere))).toBe(true);
    await joinerStore.close();

    const reopened = createPhotoStore(restarted(pair.joiner));
    await reopened.ready();
    expect((await reopened.setActive(joinerFolderId))[0]).toBeNull();
    expect((await summaryOf(reopened, joinerFolderId))?.keepAll).toEqual({ mobileData: false });

    expect(
      (await reopened.setKeepAll({ folderId: joinerFolderId, isOn: false, mobileData: false }))[0],
    ).toBeNull();
    expect((await summaryOf(reopened, joinerFolderId))?.keepAll).toBeUndefined();
    const kept = await listTimes(reopened, 3);
    expect(kept.length).toBe(2);
    expect(bothHere(kept)).toBe(true);
    await reopened.close();
    await pair.adminStore.close();
  });

  it("an unknown folder is FOLDER_NOT_FOUND", async () => {
    const pair = await albumWithBen();
    const [error] = await pair.joinerStore.setKeepAll({
      folderId: "no-such-album",
      isOn: true,
      mobileData: false,
    });
    expect(error?.code).toBe(PhotoError.FOLDER_NOT_FOUND);
    await pair.joinerStore.close();
    await pair.adminStore.close();
  });

  it("videos first: the video is the first push and the photo is next", async () => {
    const pair = await albumWithBen();
    const { joinerStore, joinerFolderId: folderId } = pair;
    const pushed: DownloadProgress[] = [];
    pair.joiner.onProgress = (progress) => pushed.push(progress);
    await joinerStore.setKeepAll({ folderId, isOn: true, mobileData: false, videosFirst: true });
    await joinerStore.setNetwork({ mobileData: false });
    const photos = await listUntil(joinerStore, bothHere);
    function idOf(name: string) {
      return photos.find((photo) => photo.name === name)?.id;
    }
    expect(pushed[0]).toMatchObject({
      folderId,
      photoId: idOf("Beach.mov"),
      next: [idOf("a.jpg")],
    });
    await joinerStore.close();
    await pair.adminStore.close();
  });

  it("videos first survives a restart", async () => {
    const pair = await albumWithBen();
    const { joinerStore, joinerFolderId } = pair;
    await joinerStore.setKeepAll({
      folderId: joinerFolderId,
      isOn: true,
      mobileData: false,
      videosFirst: true,
    });
    expect((await summaryOf(joinerStore, joinerFolderId))?.keepAll).toEqual({
      mobileData: false,
      videosFirst: true,
    });
    await joinerStore.close();

    const reopened = createPhotoStore(restarted(pair.joiner));
    await reopened.ready();
    expect((await reopened.setActive(joinerFolderId))[0]).toBeNull();
    expect((await summaryOf(reopened, joinerFolderId))?.keepAll).toEqual({
      mobileData: false,
      videosFirst: true,
    });
    await reopened.close();
    await pair.adminStore.close();
  });

  it("download first of an unknown album is FOLDER_NOT_FOUND", async () => {
    const pair = await albumWithBen();
    const [error] = await pair.joinerStore.downloadFirst({
      folderId: "no-such-album",
      photoId: "no-such-photo",
    });
    expect(error?.code).toBe(PhotoError.FOLDER_NOT_FOUND);
    await pair.joinerStore.close();
    await pair.adminStore.close();
  });

  it("download first of an album not kept in full is NOT_FOUND", async () => {
    const pair = await albumWithBen();
    const [photo] = await pair.joinerStore.list({ all: true });
    if (!photo) throw new Error("the album lists no photo");
    const [error] = await pair.joinerStore.downloadFirst({
      folderId: pair.joinerFolderId,
      photoId: photo.id,
    });
    expect(error?.code).toBe(PhotoError.NOT_FOUND);
    await pair.joinerStore.close();
    await pair.adminStore.close();
  });
});
