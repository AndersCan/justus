/**
 * A photo or video added while its album changes: during a move to new drives it ends on the new
 * ones, since the old ones are left behind, and during a Remove it never reaches the person removed.
 */
import { expect, it } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import type { VideoRequest } from "../src/video/add-video-files.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";
import { startMove } from "./fakes/move-album.ts";

type Hub = ReturnType<typeof createFakeHub>;
type PhoneDeps = ReturnType<typeof fakeStoreDeps>;

/** Holds the first copy or put a move makes to a drive it did not have before, until `release` is called. */
interface CopyGate {
  hold(): Promise<void>;
  reached: Promise<void>;
  release(): void;
}

/** Records the puts of every drive this phone opens, and which drives were opened before the move. */
interface Recorder {
  phase: "before" | "after";
  oldDrives: Set<string>;
  puts: Map<string, string[]>;
  gate?: CopyGate;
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
    const opened = await deps.drives.open(key, options);
    if (!opened[0] && opened[1]) watchDrive(opened[1], rec);
    return opened;
  };
  // The Admin's own album drive is opened here, not through `open`.
  drives.openOwn = async (namespace, options) => {
    const drive = await deps.drives.openOwn(namespace, options);
    if (!rec.puts.has(drive.key)) {
      rec.puts.set(drive.key, []);
      watchDrive(drive, rec);
    }
    return drive;
  };
  return drives;
}

function phone(hub: Hub, deviceName: string, options: { rec?: Recorder } = {}) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ hub, node, deviceName, server, videoSwitch: "on" });
  let drives = deps.drives;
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
async function threeInAlbum(ada: { rec?: Recorder }) {
  const hub = createFakeHub();
  const adaPhone = phone(hub, "Ada", ada);
  const ben = phone(hub, "Ben");
  const cleo = phone(hub, "Cleo");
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

/** Photo files written, since the move began, to a drive that was open before it. */
function photosPutOnOldDrives(rec: Recorder): string[] {
  return [...rec.oldDrives].flatMap((key) =>
    (rec.puts.get(key) ?? []).filter((path) => path.startsWith("/photos/")),
  );
}

/** Photo and video files written, since the move began, to any drive. */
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

/** Ada's phone starts to move the album and is held at its first copy: puts are recorded afresh, and drives opened now are the move's. */
async function moveHeldAtFirstCopy(album: Awaited<ReturnType<typeof threeInAlbum>>, rec: Recorder) {
  const gate = holdFirstCopy();
  await startMove(album.ada, {
    folderId: album.folderId,
    prepare(deps) {
      rec.phase = "after";
      rec.puts.clear();
      rec.gate = gate;
      deps.drives = recordingDrives({ ...deps }, rec);
    },
  });
  await gate.reached;
  return gate;
}

it("a photo added while the Admin moves the album is on the new drives, once, for everyone", async () => {
  const rec: Recorder = { phase: "before", oldDrives: new Set(), puts: new Map() };
  const album = await threeInAlbum({ rec });
  await album.ada.store.addBytes("before.jpg", new Uint8Array([1, 2, 3]));
  await until(async () => (await album.cleo.store.list()).length === 1);

  const gate = await moveHeldAtFirstCopy(album, rec);

  const adding = album.ada.store.addBytes("later.jpg", new Uint8Array([4, 5, 6]));
  await settled();
  gate.release();
  await adding;

  const names = ["before.jpg", "later.jpg"];
  const keyOf = async (holder: ReturnType<typeof phone>) =>
    (await holder.store.folders()).folders[0]?.shareKey ?? "";
  await until(async () => !rec.oldDrives.has(await keyOf(album.ada)));
  const next = await keyOf(album.ada);
  await until(async () => (await keyOf(album.cleo)) === next);
  expect((await namesOn(album.ada)).toSorted()).toEqual(names);
  await until(async () => (await namesOn(album.cleo)).length === names.length);
  expect((await namesOn(album.cleo)).toSorted()).toEqual(names);
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);

it("a video added while the Admin moves the album is refused whole, and adding it again after the move works", async () => {
  const rec: Recorder = { phase: "before", oldDrives: new Set(), puts: new Map() };
  const album = await threeInAlbum({ rec });
  const keyBefore = (await album.ada.store.folders()).folders[0]?.shareKey;
  const gate = await moveHeldAtFirstCopy(album, rec);

  const adding = album.ada.store.addVideo(videoOn(album.ada.deps));
  await settled();
  gate.release();
  const [refused] = await adding;
  expect(refused?.code).toBe(PhotoError.ALBUM_NOT_CHANGED);
  await until(async () => (await album.ada.store.folders()).folders[0]?.shareKey !== keyBefore);
  expect(photosPut(rec)).toEqual([]);
  expect(await namesOn(album.ada)).toEqual([]);

  const [error, video] = await album.ada.store.addVideo(videoOn(album.ada.deps));
  expect(error).toBeNull();
  expect(photosPutOnOldDrives(rec)).toEqual([]);
  expect(photosPut(rec)).toEqual([`/photos/${video?.id}.mp4`]);
  expect(await namesOn(album.ada)).toEqual(["Beach.mov"]);
  await until(async () => (await namesOn(album.cleo)).includes("Beach.mov"));
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);

async function namesOn(holder: Pick<ReturnType<typeof phone>, "store">): Promise<string[]> {
  return (await holder.store.list()).map((photo) => photo.name);
}

it("a photo added while a removal is unfinished is refused and never reaches the person removed", async () => {
  const album = await threeInAlbum({});
  const { shareKey } = (await album.ada.store.folders()).folders[0] ?? {};
  if (shareKey === undefined) throw new Error("no album");
  const [failed, drive] = await album.ada.deps.drives.open(shareKey, {
    albumKey: albumKeyFor(album.ada.deps, { driveKey: shareKey }),
  });
  if (failed) throw failed;
  const put = drive.put.bind(drive);
  drive.put = (...args: Parameters<typeof put>) =>
    args[0] === "/removed-people.json" ? Promise.reject(new Error("disk full")) : put(...args);
  expect((await album.ada.store.removeMember(album.folderId, album.benKey))[0]).not.toBeNull();

  const [refused] = await album.ada.store.addBytes("later.jpg", new Uint8Array([4, 5, 6]));
  expect(refused?.code).toBe(PhotoError.ALBUM_NOT_CHANGED);
  await settled();
  expect(await namesOn(album.ben)).toEqual([]);
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);

it("a photo added right after the tap on Remove never reaches the person removed", async () => {
  const album = await threeInAlbum({});
  const removing = album.ada.store.removeMember(album.folderId, album.benKey);
  const adding = album.ada.store.addBytes("later.jpg", new Uint8Array([4, 5, 6]));
  expect((await removing)[0]).toBeNull();
  expect((await adding)[0]).toBeNull();
  await until(async () => (await namesOn(album.cleo)).includes("later.jpg"));
  await settled();
  expect(await namesOn(album.ben)).toEqual([]);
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
