/**
 * While the Admin is moving an album away from someone removed from it, a photo the Admin adds
 * is written to the new drives only. The old drives still hold the removed person's key, so a
 * write there would reach them. The add waits for the move, or is refused if the move is still owed.
 */
import { expect, it } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import type { VideoRequest } from "../src/video/add-video-files.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
} from "./fakes/fake-store-deps.ts";

type Hub = ReturnType<typeof createFakeHub>;
type PhoneDeps = ReturnType<typeof fakeStoreDeps>;

interface CutShort {
  armed?: boolean;
  firstKey?: string;
  abandoned?: string;
}

/** Holds the first copy or put a move makes to a drive it did not have before, until `release` is called. */
interface CopyGate {
  hold(): Promise<void>;
  reached: Promise<void>;
  release(): void;
}

/** Records the puts of every drive this phone opens, and which drives were opened before the removal. */
interface Recorder {
  phase: "before" | "after";
  oldDrives: Set<string>;
  puts: Map<string, string[]>;
  gate?: CopyGate;
  /** Holds each open of a drive this phone did not have before the removal. */
  newDrives?: Promise<void>;
  /** Holds the first join after the removal once it has read the album, when it opens this phone's own drive. */
  firstJoin?: Promise<void>;
  isAlbumOpened?: boolean;
  isJoinHeld?: boolean;
}

function holdFirstCopy(): CopyGate {
  let release = (): void => {};
  let reach = (): void => {};
  let taken = false;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  return {
    async hold() {
      if (taken) return;
      taken = true;
      reach();
      await released;
    },
    reached,
    release,
  };
}

/** Wraps the drive in place, so the store's identity checks on it still hold. */
function watchDrive(drive: Drive, rec: Recorder): void {
  if (rec.phase === "before") rec.oldDrives.add(drive.key);
  const put = drive.put.bind(drive);
  const copyTo = drive.copyTo.bind(drive);
  const writeStream = drive.writeStream.bind(drive);
  drive.put = async (...args) => {
    const seen = rec.puts.get(drive.key) ?? [];
    seen.push(args[0]);
    rec.puts.set(drive.key, seen);
    if (!rec.oldDrives.has(drive.key)) await rec.gate?.hold();
    return put(...args);
  };
  drive.writeStream = (...args) => {
    rec.puts.set(drive.key, [...(rec.puts.get(drive.key) ?? []), args[0]]);
    return writeStream(...args);
  };
  drive.copyTo = async (...args) => {
    const [, to] = args;
    if (!rec.oldDrives.has(to.key)) await rec.gate?.hold();
    return copyTo(...args);
  };
}

function recordingDrives(deps: PhoneDeps, rec: Recorder): DriveStore {
  const drives: DriveStore = Object.create(deps.drives);
  drives.open = async (key, options) => {
    if (rec.phase === "after" && !rec.oldDrives.has(key)) {
      rec.isAlbumOpened = true;
      await rec.newDrives;
    }
    const opened = await deps.drives.open(key, options);
    if (!opened[0] && opened[1]) watchDrive(opened[1], rec);
    return opened;
  };
  // The Admin's own album drive is opened here, not through `open`.
  drives.openOwn = async (namespace, options) => {
    if (rec.firstJoin && rec.isAlbumOpened && !rec.isJoinHeld && namespace?.startsWith("ask/")) {
      rec.isJoinHeld = true;
      await rec.firstJoin;
    }
    const drive = await deps.drives.openOwn(namespace, options);
    if (!rec.puts.has(drive.key)) {
      rec.puts.set(drive.key, []);
      watchDrive(drive, rec);
    }
    return drive;
  };
  return drives;
}

/** Fails the one open on the new key of a key change, once `cut.armed` is set. */
function cutMoveDrives(deps: PhoneDeps, cut: CutShort): DriveStore {
  const drives: DriveStore = Object.create(deps.drives);
  drives.newAlbumKey = () => {
    const made = deps.drives.newAlbumKey();
    if (!made[0] && cut.armed && cut.firstKey === undefined) cut.firstKey = made[1].key;
    return made;
  };
  drives.open = (key, options) => {
    const hex = options.albumKey ? Buffer.from(options.albumKey).toString("hex") : undefined;
    const isCut = cut.abandoned === undefined && hex !== undefined && hex === cut.firstKey;
    if (isCut) {
      cut.abandoned = key;
      return Promise.resolve([new Error("cut short"), null]);
    }
    return deps.drives.open(key, options);
  };
  return drives;
}

function phone(hub: Hub, deviceName: string, options: { cut?: CutShort; rec?: Recorder } = {}) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ hub, node, deviceName, server, videoSwitch: "on" });
  let drives = deps.drives;
  if (options.cut) drives = cutMoveDrives({ ...deps, drives }, options.cut);
  if (options.rec) drives = recordingDrives({ ...deps, drives }, options.rec);
  const store = createPhotoStore({ ...deps, drives });
  return { deps, store };
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  await expect.poll(done, { timeout: 15_000, interval: 20 }).toBe(true);
}

function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 300));
}

function identityOf(holder: ReturnType<typeof phone>): string {
  return (holder.store.debugState() as { identityDrive: string }).identityDrive;
}

/** Ada made the album; Ben and Cleo joined through the invite. Ada's phone takes `ada`'s options. */
async function threeInAlbum(ada: { cut?: CutShort; rec?: Recorder; cleoRec?: Recorder }) {
  const hub = createFakeHub();
  const adaPhone = phone(hub, "Ada", ada);
  const ben = phone(hub, "Ben");
  const cleo = phone(hub, "Cleo", { rec: ada.cleoRec });
  for (const member of [adaPhone, ben, cleo]) await member.store.ready();
  const created = await adaPhone.store.createFolder("Trip");
  const [, createdBody] = created;
  if (!createdBody) throw new Error("album not created");
  const folderId = createdBody.folder.id;
  const inviteCode = createdBody.folder.invite?.code;
  if (inviteCode === undefined) throw new Error("no invite");
  let benKey = "";
  for (const joiner of [ben, cleo]) {
    await joiner.store.ask({ code: inviteCode, owner: identityOf(adaPhone) });
    let requesterKey = "";
    await until(async () => {
      requesterKey = (await adaPhone.store.requests()).requests[0]?.requesterKey ?? "";
      return requesterKey !== "";
    });
    expect((await adaPhone.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
    if (joiner === ben) benKey = requesterKey;
    await until(async () => (await joiner.store.folders()).folders.length === 1);
  }
  const cleoId = (await cleo.store.folders()).folders[0]?.id ?? "";
  await adaPhone.store.setActive(folderId);
  await cleo.store.setActive(cleoId);
  await ben.store.setActive((await ben.store.folders()).folders[0]?.id ?? "");
  return { hub, ada: adaPhone, ben, cleo, folderId, benKey };
}

/** Photo files written, since the removal began, to a drive that was open before it. */
function photosPutOnOldDrives(rec: Recorder): string[] {
  return [...rec.oldDrives].flatMap((key) =>
    (rec.puts.get(key) ?? []).filter((path) => path.startsWith("/photos/")),
  );
}

/** Photo and video files written, since the removal began, to any drive. */
function photosPut(rec: Recorder): string[] {
  // A drive opened twice is watched twice.
  return [...new Set([...rec.puts.values()].flat())].filter((path) => path.startsWith("/photos/"));
}

const CLEAN_VIDEO = readFileSync(
  new URL("../../../packages/core/fixtures/video/clean.mp4", import.meta.url),
);

/** A shrunk video and its poster in the cache folder, as the host leaves them. */
function videoOn(deps: PhoneDeps): VideoRequest {
  const path = join(deps.cacheDir, "shrunk.mp4");
  const poster = join(deps.cacheDir, "shrunk.jpg");
  deps.fs.writeFileSync(path, CLEAN_VIDEO);
  deps.fs.writeFileSync(poster, Buffer.concat([Buffer.from("ffd8ff", "hex"), Buffer.alloc(320)]));
  const source = { name: "Beach.mov", sha256: "ab".repeat(32), size: 9_000_000 };
  return { path, poster, quality: "default", source };
}

/** From here on puts are recorded afresh, and drives opened now are the move's. */
function removalBegins(rec: Recorder): void {
  rec.phase = "after";
  for (const key of rec.puts.keys()) rec.puts.set(key, []);
}

it("a photo added while the Admin moves the album after a removal never lands on the old drives", async () => {
  const rec: Recorder = { phase: "before", oldDrives: new Set(), puts: new Map() };
  const album = await threeInAlbum({ rec });
  await album.ada.store.addBytes("before.jpg", new Uint8Array([1, 2, 3]));
  await until(async () => (await album.cleo.store.list()).length === 1);

  removalBegins(rec);
  rec.gate = holdFirstCopy();
  const removing = album.ada.store.removeMember(album.folderId, album.benKey);
  await rec.gate.reached;

  const adding = album.ada.store.addBytes("later.jpg", new Uint8Array([4, 5, 6]));
  await settled();
  rec.gate.release();
  await removing;
  await adding;

  expect(rec.oldDrives.size).toBeGreaterThan(0);
  expect(photosPutOnOldDrives(rec)).toEqual([]);
  await until(async () =>
    (await album.cleo.store.list()).some((photo) => photo.name === "later.jpg"),
  );
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);

it("a video added while the Admin moves the album after a removal waits and lands on the new drives", async () => {
  const rec: Recorder = { phase: "before", oldDrives: new Set(), puts: new Map() };
  const album = await threeInAlbum({ rec });
  removalBegins(rec);
  rec.gate = holdFirstCopy();
  const removing = album.ada.store.removeMember(album.folderId, album.benKey);
  await rec.gate.reached;

  const adding = album.ada.store.addVideo(videoOn(album.ada.deps));
  await settled();
  expect(photosPut(rec)).toEqual([]);
  rec.gate.release();
  await removing;
  const [error, video] = await adding;

  expect(error).toBeNull();
  expect(photosPutOnOldDrives(rec)).toEqual([]);
  expect(photosPut(rec)).toEqual([`/photos/${video?.id}.mp4`]);
  await until(async () => (await album.cleo.store.list()).some(({ id }) => id === video?.id));
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);

it("a photo added while a failed removal's move is still owed never lands on the old drives", async () => {
  const cut: CutShort = {};
  const rec: Recorder = { phase: "before", oldDrives: new Set(), puts: new Map() };
  const album = await threeInAlbum({ cut, rec });
  await album.ada.store.addBytes("before.jpg", new Uint8Array([1, 2, 3]));
  await until(async () => (await album.cleo.store.list()).length === 1);

  removalBegins(rec);
  cut.armed = true;
  await album.ada.store.removeMember(album.folderId, album.benKey);
  await until(() => cut.abandoned !== undefined);

  await album.ada.store.addBytes("later.jpg", new Uint8Array([4, 5, 6]));
  await settled();

  expect(photosPutOnOldDrives(rec)).toEqual([]);
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);

it("a photo added right after the tap on Remove never lands on the old drives", async () => {
  const rec: Recorder = { phase: "before", oldDrives: new Set(), puts: new Map() };
  const album = await threeInAlbum({ rec });

  removalBegins(rec);
  const removing = album.ada.store.removeMember(album.folderId, album.benKey);
  const adding = album.ada.store.addBytes("later.jpg", new Uint8Array([4, 5, 6]));
  expect((await removing)[0]).toBeNull();
  expect((await adding)[0]).toBeNull();

  expect(photosPutOnOldDrives(rec)).toEqual([]);
  await until(async () =>
    (await album.cleo.store.list()).some((photo) => photo.name === "later.jpg"),
  );
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);

function followedAsks(holder: ReturnType<typeof phone>): number {
  return (holder.store.debugState() as { asks: unknown[] }).asks.length;
}

it("a Collaborator's photo waits once their phone knows the album is moving after a removal", async () => {
  const cleoRec: Recorder = { phase: "before", oldDrives: new Set(), puts: new Map() };
  const album = await threeInAlbum({ cleoRec });
  await album.cleo.store.addBytes("before.jpg", new Uint8Array([1, 2, 3]));
  await until(async () => (await album.ada.store.list()).length === 1);

  removalBegins(cleoRec);
  let release = (): void => {};
  cleoRec.newDrives = new Promise<void>((resolve) => {
    release = resolve;
  });
  expect((await album.ada.store.removeMember(album.folderId, album.benKey))[0]).toBeNull();
  await until(() => followedAsks(album.cleo) > 0);

  const adding = album.cleo.store.addBytes("later.jpg", new Uint8Array([4, 5, 6]));
  await settled();
  expect(photosPutOnOldDrives(cleoRec)).toEqual([]);
  release();
  expect((await adding)[0]).toBeNull();
  expect(photosPutOnOldDrives(cleoRec)).toEqual([]);
  await until(async () =>
    (await album.ada.store.list()).some((photo) => photo.name === "later.jpg"),
  );
  expect(followedAsks(album.cleo)).toBe(0);
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);

/** Cleo's phone, started again with one request to follow a move of the album in its saved state. */
async function restartedWithAsk(ask: { status: string; isOnLeftDrives: boolean }) {
  const album = await threeInAlbum({});
  for (const member of [album.ada, album.ben, album.cleo]) await member.store.close();
  const file = join(album.cleo.deps.storageDir, "justus.json");
  const saved = JSON.parse(album.cleo.deps.fs.readFileSync(file, "utf8"));
  const [folder] = saved.folders;
  saved.asks = [
    {
      code: "ab".repeat(32),
      owner: folder.invite.owner,
      askedAt: 1,
      status: ask.status,
      replaces: folder.id,
      ...(ask.isOnLeftDrives ? { replacedKey: folder.shareKey } : {}),
    },
  ];
  album.cleo.deps.fs.writeFileSync(file, JSON.stringify(saved));
  const store = createPhotoStore(restarted(album.cleo.deps));
  await store.ready();
  const [refused] = await store.addBytes("later.jpg", new Uint8Array([4, 5, 6]), folder.id);
  await store.close();
  return refused?.code;
}

it("a photo is refused while the album is on drives the Admin left, however the request to follow ended", async () => {
  expect(await restartedWithAsk({ status: "waiting", isOnLeftDrives: true })).toBe(
    PhotoError.ALBUM_NOT_CHANGED,
  );
  expect(await restartedWithAsk({ status: "linkOff", isOnLeftDrives: true })).toBe(
    PhotoError.ALBUM_NOT_CHANGED,
  );
}, 60_000);

it("a request to follow left over from an earlier move does not hold up photos", async () => {
  expect(await restartedWithAsk({ status: "waiting", isOnLeftDrives: false })).toBeUndefined();
}, 60_000);

it("an earlier move that finishes late never takes a phone back to drives the Admin left", async () => {
  const cleoRec: Recorder = { phase: "before", oldDrives: new Set(), puts: new Map() };
  const album = await threeInAlbum({ cleoRec });
  const dan = phone(album.hub, "Dan");
  await dan.store.ready();
  async function adasAlbum() {
    const { folders } = await album.ada.store.folders();
    return folders.find((folder) => folder.id === album.folderId);
  }
  await joinThroughAsk(
    album.ada.store,
    album.folderId,
    dan.store,
    (await adasAlbum())?.shareKey ?? "",
  );

  removalBegins(cleoRec);
  let release = (): void => {};
  cleoRec.firstJoin = new Promise<void>((resolve) => {
    release = resolve;
  });
  expect((await album.ada.store.removeMember(album.folderId, album.benKey))[0]).toBeNull();
  await until(() => cleoRec.isJoinHeld === true);
  // Dan's phone has followed the first move, so his key is a new one.
  async function dansKey() {
    const { members } = await album.ada.store.status();
    return members.find((member: { name: string; key: string }) => member.name === "Dan")?.key;
  }
  await until(async () => (await dansKey()) !== undefined);
  const danKey = (await dansKey()) ?? "";
  expect((await album.ada.store.removeMember(album.folderId, danKey))[0]).toBeNull();
  // Long enough for the second move to reach Cleo's phone while the first is still held.
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  release();

  const latest = (await adasAlbum())?.shareKey;
  async function cleosKey() {
    return (await album.cleo.store.folders()).folders[0]?.shareKey;
  }
  await until(async () => (await cleosKey()) === latest);
  await settled();
  await settled();
  expect(await cleosKey()).toBe(latest);
  expect((await album.cleo.store.folders()).folders).toHaveLength(1);
  for (const member of [album.ada, album.ben, album.cleo, dan]) await member.store.close();
}, 60_000);

it("following one move while a newer one waits never leaves a moment in which photos are let in", async () => {
  const cleoRec: Recorder = { phase: "before", oldDrives: new Set(), puts: new Map() };
  const album = await threeInAlbum({ cleoRec });
  removalBegins(cleoRec);
  let release = (): void => {};
  cleoRec.newDrives = new Promise<void>((resolve) => {
    release = resolve;
  });
  expect((await album.ada.store.removeMember(album.folderId, album.benKey))[0]).toBeNull();
  const file = join(album.cleo.deps.storageDir, "justus.json");
  function read() {
    return JSON.parse(album.cleo.deps.fs.readFileSync(file, "utf8"));
  }
  await until(() => read().asks?.[0]?.status === "accepted");
  const closing = album.cleo.store.close();
  release();
  await closing;

  const saved = read();
  const [move] = saved.asks;
  const leftKey = saved.folders[0].shareKey;
  const newer = { code: "cd".repeat(32), owner: move.owner, askedAt: 2, status: "waiting" };
  saved.asks.push({ ...newer, replaces: move.replaces, replacedKey: leftKey });
  album.cleo.deps.fs.writeFileSync(file, JSON.stringify(saved));

  const deps = restarted(album.cleo.deps);
  /** The newer request's mark and the album's key, at each save. */
  const saves: { marked: string; key: string }[] = [];
  const recordingFs = Object.create(deps.fs);
  recordingFs.renameSync = (source: string, target: string) => {
    deps.fs.renameSync(source, target);
    if (target !== file) return;
    const { asks, folders } = read();
    const waiting = asks.find((ask: { code: string }) => ask.code === newer.code);
    saves.push({ marked: waiting?.replacedKey, key: folders[0]?.shareKey });
  };
  const store = createPhotoStore({ ...deps, fs: recordingFs });
  await store.ready();
  await until(async () => (await store.folders()).folders[0]?.shareKey !== leftKey);
  await settled();
  expect(saves.some((save) => save.key !== leftKey)).toBe(true);
  expect(saves.filter((save) => save.marked !== save.key)).toEqual([]);
  const [refused] = await store.addBytes("later.jpg", new Uint8Array([4, 5, 6]), move.replaces);
  expect(refused?.code).toBe(PhotoError.ALBUM_NOT_CHANGED);
  await store.close();
  await Promise.all([album.ada.store.close(), album.ben.store.close()]);
}, 60_000);
