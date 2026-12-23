/** A video that is being copied to another album stops for whatever else the person does there, on real drives. */
import nodeFs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { PhotoError } from "../src/photo-error.ts";
import { copyOwnPhoto } from "../src/photos/copy-own-photo.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { createCancelSwitch } from "../src/video/cancel-switch.ts";
import { albumIn, askToJoin, eventually, sharedAlbum, type Peer } from "./p2p-scenarios.ts";
import { realNet, type Net } from "./real-peers.ts";

const MP4 = readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/chrome.mp4", import.meta.url)),
);
/** A slowed copy of the video takes this long. */
const COPY_MS = 10_000;
/** The video is this many pieces of storage. A copy stops between two of them. */
const PIECES = 4;
/** How long a piece takes while a test only waits for the copy to start again. */
const QUICK_PIECE_MS = 1_000;
/** Far below `COPY_MS`, with room for a busy machine. */
const SOON_MS = 5_000;

interface Slow {
  isOn: boolean;
  /** The pieces of a video the phone has begun to write while slow. */
  begun: number;
  pieceMs: number;
}

const nets: Net[] = [];
const slowPhones: Slow[] = [];
afterEach(async () => {
  for (const slow of slowPhones.splice(0)) slow.isOn = false;
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Once on, the phone waits after each piece of a video it writes, as a slow phone does. Off again, or with a shorter `pieceMs`, a wait that runs ends too. */
function slowWrites(peer: Peer) {
  const slow: Slow = { isOn: false, begun: 0, pieceMs: COPY_MS / PIECES };
  slowPhones.push(slow);
  const openOwn = peer.drives.openOwn.bind(peer.drives);
  peer.drives.openOwn = async (...args) => {
    const drive: Drive = await openOwn(...args);
    const writeStream = drive.writeStream.bind(drive);
    drive.writeStream = (path, options) => {
      const writer = writeStream(path, options);
      if (!slow.isOn || !path.endsWith(".mp4")) return writer;
      const write = async (piece: Uint8Array) => {
        slow.begun += 1;
        await writer.write(piece);
        const writtenAt = Date.now();
        while (slow.isOn && Date.now() - writtenAt < slow.pieceMs) await sleep(20);
      };
      return { ...writer, write };
    };
    return drive;
  };
  return slow;
}

interface PhonesOptions {
  enrolmentWaitMs?: number;
  fs?: typeof nodeFs;
}

async function phones(options: PhonesOptions = {}) {
  const net = await realNet();
  nets.push(net);
  const slows = new Map<string, Slow>();
  const slowNet: Net = {
    ...net,
    async peer(name, storageDir) {
      const peer = await net.peer(name, storageDir, { ...options, videoSwitch: "on" });
      slows.set(name, slowWrites(peer));
      return peer;
    },
  };
  const { admin, joiner, folderId, joinerFolderId } = await sharedAlbum(slowNet, "Ada", "Ben");
  const { members } = await admin.store.status();
  const benKey = members.find((member: { name: string }) => member.name === "Ben")?.key ?? "";
  return { admin, joiner, slows, folderId, joinerFolderId, benKey, slowNet };
}

/** Ada's album with Ben and Cy in it. `removeCy` ends once Ben has the album's new drives. */
async function phonesWithCy(options: PhonesOptions = {}) {
  const album = await phones(options);
  const { admin, joiner, folderId, joinerFolderId, slowNet } = album;
  const cy = await slowNet.peer("Cy");
  await askToJoin(admin, folderId, cy);
  const { requests } = await eventually(
    () => admin.store.requests(),
    (answer) => answer.requests.length === 1,
    "Cy's request",
  );
  const cyKey = requests[0]?.requesterKey ?? "";
  const [refused] = await admin.store.respond(folderId, cyKey, true, "member");
  if (refused) throw refused;
  const keyOn = async (peer: Peer, id: string) =>
    (await peer.store.folders()).folders.find((folder) => folder.id === id)?.shareKey ?? "";
  const oldKey = await keyOn(admin, folderId);
  await eventually(
    () => albumIn(cy.store, oldKey),
    (folder) => folder?.role === "member" && !folder.pending,
    "Cy in the album",
  );
  async function removeCy() {
    const { members } = await admin.store.status();
    const member = members.find((person: { name: string }) => person.name === "Cy");
    const [error] = await admin.store.removeMember(folderId, member?.key ?? "");
    if (error) throw error;
    await eventually(
      () => keyOn(joiner, joinerFolderId),
      (key) => key !== "" && key !== oldKey,
      "Ben on the album's new drives",
      60_000,
    );
  }
  return { ...album, removeCy };
}

interface StartCopyOptions {
  /** The album the video is in. Without it, a new one. */
  fromFolderId?: string;
  toFolderId: string;
  slow?: Slow;
  jobId?: string;
}

async function startAlbum(peer: Peer, name: string): Promise<string> {
  const [error, made] = await peer.store.createFolder(name);
  if (error) throw error;
  return made.folder.id;
}

/** An album with one video of the phone's own, whose copy to `toFolderId` has begun. */
async function startCopy(peer: Peer, options: StartCopyOptions) {
  const { toFolderId, slow, jobId = "copy-1" } = options;
  if (!slow) throw new Error("the phone has no slow writes");
  const fromFolderId = options.fromFolderId ?? (await startAlbum(peer, "Trip"));
  const folder = join(peer.storageDir, "cache", "video");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "video.mp4");
  const poster = join(folder, "poster.jpg");
  writeFileSync(path, MP4);
  writeFileSync(poster, Buffer.from("ffd8ffe0", "hex"));
  slow.isOn = false;
  const source = { name: "Trip.mov", sha256: "ab".repeat(32), size: 9_000_000 };
  const [refused, video] = await peer.store.addVideo({
    path,
    poster,
    quality: "default",
    source,
    folderId: fromFolderId,
  });
  if (refused) throw refused;
  slow.isOn = true;
  const begunBefore = slow.begun;
  const copy = peer.store.copyTo(video.id, { fromFolderId, toFolderId, jobId });
  await vi.waitFor(() => expect(slow.begun).toBe(begunBefore + 1), { timeout: 10_000 });
  await sleep(500);
  return { id: video.id, fromFolderId, copy, slow };
}

/** Runs `act` and checks that it is soon done. */
async function soon<T>(what: string, act: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  const result = await act();
  const ms = Date.now() - startedAt;
  expect({ what, isSoon: ms < SOON_MS }).toEqual({ what, isSoon: true });
  return result;
}

async function namesIn(peer: Peer, folderId: string): Promise<string[]> {
  const photos = await peer.store.list({ all: true });
  const inAlbum = photos.filter((photo) => photo.folderId === folderId);
  return inAlbum.map((photo) => photo.name).toSorted();
}

/** Adds the app would still have to clean up at its next start. */
function unfinishedOn(peer: Peer): string[] {
  const dir = join(peer.storageDir, "video-adds");
  return existsSync(dir) ? readdirSync(dir) : [];
}

it("Stop ends the copy with nothing left, and the video can be copied again", async () => {
  const { admin, slows, folderId } = await phones();
  const running = await startCopy(admin, { toFolderId: folderId, slow: slows.get("Ada") });
  const { id, fromFolderId, copy, slow } = running;
  const [error] = await soon("Stop", async () => {
    expect(await admin.store.cancelAddVideo("copy-1")).toBe(true);
    return copy;
  });
  expect(error?.code).toBe(PhotoError.REQUEST_CANCELLED);
  expect(await namesIn(admin, folderId)).toEqual(["a.jpg"]);
  expect(unfinishedOn(admin)).toEqual([]);

  slow.isOn = false;
  const albums = { fromFolderId, toFolderId: folderId };
  const again = await admin.store.copyTo(id, { ...albums, jobId: "copy-2" });
  expect(again).toEqual([null, { copied: true }]);
  // Too late: what landed stays.
  expect(await admin.store.cancelAddVideo("copy-2")).toBe(false);
  expect(await namesIn(admin, folderId)).toEqual(["Trip.mov", "a.jpg"]);
}, 60_000);

it("a photo added and a person removed during the copy go first, and the copy still lands", async () => {
  const { admin, slows, folderId, benKey } = await phones();
  const slow = slows.get("Ada");
  const { copy } = await startCopy(admin, { toFolderId: folderId, slow });
  const bytes = new Uint8Array([213, 2, 3]);
  const [addError] = await soon("add a photo", () =>
    admin.store.addBytes("new.jpg", bytes, folderId),
  );
  expect(addError).toBeNull();
  await vi.waitFor(() => expect(slow?.begun).toBe(2), { timeout: 10_000 });
  const [removeError] = await soon("Remove", () => admin.store.removeMember(folderId, benKey));
  expect(removeError).toBeNull();
  if (slow) slow.isOn = false;
  expect(await copy).toEqual([null, { copied: true }]);
  expect(await namesIn(admin, folderId)).toEqual(["Trip.mov", "a.jpg", "new.jpg"]);
  expect(unfinishedOn(admin)).toEqual([]);
}, 90_000);

it("Delete of either album does not wait for the copy, and leaves nothing of it", async () => {
  const { admin, slows, folderId } = await phones();
  const slow = slows.get("Ada");
  const { copy, fromFolderId } = await startCopy(admin, { toFolderId: folderId, slow });
  const [error] = await soon("Delete the source", () => admin.store.deleteAlbum(fromFolderId));
  expect(error).toBeNull();
  const [stopped] = await soon("copy after Delete the source", () => copy);
  expect(stopped?.code).toBe(PhotoError.NOT_FOUND);
  expect(await namesIn(admin, folderId)).toEqual(["a.jpg"]);
  expect(unfinishedOn(admin)).toEqual([]);

  const second = await startCopy(admin, { toFolderId: folderId, slow, jobId: "copy-2" });
  const [deleteError] = await soon("Delete", () => admin.store.deleteAlbum(folderId));
  expect(deleteError).toBeNull();
  const [stoppedToo] = await soon("copy after Delete", () => second.copy);
  expect(stoppedToo).not.toBeNull();
}, 60_000);

it("Leave does not wait for the copy", async () => {
  const { joiner, slows, joinerFolderId } = await phones();
  const { copy } = await startCopy(joiner, { toFolderId: joinerFolderId, slow: slows.get("Ben") });
  const [error] = await soon("Leave", () => joiner.store.leaveAlbum(joinerFolderId));
  expect(error).toBeNull();
  const [stopped] = await soon("copy after Leave", () => copy);
  expect(stopped).not.toBeNull();
}, 60_000);

it("a person who is removed while copying to the album stops copying", async () => {
  const { admin, joiner, slows, folderId, joinerFolderId, benKey } = await phones();
  const { copy } = await startCopy(joiner, { toFolderId: joinerFolderId, slow: slows.get("Ben") });
  const [error] = await admin.store.removeMember(folderId, benKey);
  expect(error).toBeNull();
  const [stopped] = await soon("copy after being removed", () => copy);
  expect(stopped?.code).toBe(PhotoError.NOT_A_MEMBER);
  expect(unfinishedOn(joiner)).toEqual([]);
}, 60_000);

interface AddOptions {
  folderId: string;
  count: number;
  /** The number of the first photo. */
  from?: number;
}

/** Adds photos one by one, each once the one before is in and the page has read the next. */
async function addOneByOne(peer: Peer, options: AddOptions) {
  const { folderId, count, from = 0 } = options;
  for (let number = from; number < from + count; number += 1) {
    const bytes = new Uint8Array([213, number, 7]);
    const [error] = await peer.store.addBytes(`p${number}.jpg`, bytes, folderId);
    if (error) throw error;
    await sleep(100);
  }
}

it("a copy that photos are added beside, one by one, starts again at most twice and ends", async () => {
  const { admin, slows, folderId } = await phones();
  const slow = slows.get("Ada");
  if (!slow) throw new Error("the phone has no slow writes");
  slow.pieceMs = QUICK_PIECE_MS;
  const { copy } = await startCopy(admin, { toFolderId: folderId, slow });
  let piecesAtTheEnd = 0;
  const landed = copy.then((result) => {
    piecesAtTheEnd = slow.begun;
    return result;
  });
  await addOneByOne(admin, { folderId, count: 25 });
  // Two stopped tries of a piece each, and the whole one.
  expect(await landed).toEqual([null, { copied: true }]);
  expect(piecesAtTheEnd).toBeLessThanOrEqual(2 * (PIECES - 1) + PIECES);
  expect(await namesIn(admin, folderId)).toHaveLength(27);
  expect(unfinishedOn(admin)).toEqual([]);
}, 120_000);

/** A copy that gave way as often as it does, and now has its turn while a photo waits. */
async function startKeptCopy(peer: Peer, options: StartCopyOptions) {
  if (options.slow) options.slow.pieceMs = QUICK_PIECE_MS;
  const running = await startCopy(peer, options);
  const { slow } = running;
  const adding = addOneByOne(peer, { folderId: options.toFolderId, count: 3 });
  // It keeps its turn once it writes a second piece with the third photo in line.
  await vi.waitFor(() => expect(slow.begun).toBe(4), { timeout: 20_000, interval: 20 });
  slow.pieceMs = COPY_MS / PIECES;
  return { ...running, adding: adding.catch(() => undefined) };
}

it("Stop and Delete still get in when a copy no longer gives way to photos", async () => {
  const { admin, slows, folderId } = await phones();
  const slow = slows.get("Ada");
  const running = await startKeptCopy(admin, { toFolderId: folderId, slow });
  const { copy, adding, id, fromFolderId } = running;
  const [error] = await soon("Stop", async () => {
    expect(await admin.store.cancelAddVideo("copy-1")).toBe(true);
    return copy;
  });
  expect(error?.code).toBe(PhotoError.REQUEST_CANCELLED);
  await adding;
  expect(await namesIn(admin, folderId)).toEqual(["a.jpg", "p0.jpg", "p1.jpg", "p2.jpg"]);

  if (!slow) throw new Error("the phone has no slow writes");
  slow.pieceMs = QUICK_PIECE_MS;
  const begunBefore = slow.begun;
  const albums = { fromFolderId, toFolderId: folderId };
  const second = admin.store.copyTo(id, { ...albums, jobId: "copy-2" });
  await vi.waitFor(() => expect(slow.begun).toBe(begunBefore + 1), { timeout: 10_000 });
  const late = addOneByOne(admin, { folderId, count: 60, from: 3 }).catch(() => undefined);
  await vi.waitFor(() => expect(slow.begun).toBe(begunBefore + 4), { timeout: 20_000 });
  slow.pieceMs = COPY_MS / PIECES;
  const [deleteError] = await soon("Delete", () => admin.store.deleteAlbum(folderId));
  expect(deleteError).toBeNull();
  const [stopped] = await soon("copy after Delete", () => second);
  expect(stopped).not.toBeNull();
  await late;
}, 120_000);

it("Remove still gets in when a copy no longer gives way to photos, and the copy lands after it", async () => {
  const { admin, slows, folderId, benKey } = await phones();
  const running = await startKeptCopy(admin, { toFolderId: folderId, slow: slows.get("Ada") });
  const [error] = await soon("Remove", () => admin.store.removeMember(folderId, benKey));
  expect(error).toBeNull();
  running.slow.isOn = false;
  await running.adding;
  expect(await running.copy).toEqual([null, { copied: true }]);
  const names = ["Trip.mov", "a.jpg", "p0.jpg", "p1.jpg", "p2.jpg"];
  expect(await namesIn(admin, folderId)).toEqual(names);
  expect(unfinishedOn(admin)).toEqual([]);
}, 120_000);

it("Leave still gets in when a copy no longer gives way to photos", async () => {
  const { joiner, slows, joinerFolderId } = await phones();
  const toFolderId = joinerFolderId;
  const { copy } = await startKeptCopy(joiner, { toFolderId, slow: slows.get("Ben") });
  const [error] = await soon("Leave", () => joiner.store.leaveAlbum(joinerFolderId));
  expect(error).toBeNull();
  const [stopped] = await soon("copy after Leave", () => copy);
  expect(stopped).not.toBeNull();
}, 60_000);

it("the same video goes to two albums asked for at once, and a copy still in line can be stopped", async () => {
  const { admin, slows, folderId } = await phones();
  const familyId = await startAlbum(admin, "Family");
  const workId = await startAlbum(admin, "Work");
  const running = await startCopy(admin, { toFolderId: folderId, slow: slows.get("Ada") });
  const { copy, id, fromFolderId, slow } = running;
  const toFamily = admin.store.copyTo(id, { fromFolderId, toFolderId: familyId, jobId: "copy-2" });
  const toWork = admin.store.copyTo(id, { fromFolderId, toFolderId: workId, jobId: "copy-3" });
  const [stopped] = await soon("Stop in line", async () => {
    expect(await admin.store.cancelAddVideo("copy-3")).toBe(true);
    return toWork;
  });
  expect(stopped?.code).toBe(PhotoError.REQUEST_CANCELLED);
  slow.isOn = false;
  expect(await copy).toEqual([null, { copied: true }]);
  expect(await toFamily).toEqual([null, { copied: true }]);
  expect(await namesIn(admin, workId)).toEqual([]);
}, 60_000);

it("a second try while the first still stops waits for it and lands", async () => {
  const { admin, slows, folderId } = await phones();
  const running = await startCopy(admin, { toFolderId: folderId, slow: slows.get("Ada") });
  const { copy, id, fromFolderId, slow } = running;
  expect(await admin.store.cancelAddVideo("copy-1")).toBe(true);
  slow.isOn = false;
  const albums = { fromFolderId, toFolderId: folderId };
  const again = admin.store.copyTo(id, { ...albums, jobId: "copy-2" });
  expect((await copy)[0]?.code).toBe(PhotoError.REQUEST_CANCELLED);
  expect(await again).toEqual([null, { copied: true }]);
  expect(await namesIn(admin, folderId)).toEqual(["Trip.mov", "a.jpg"]);
}, 60_000);

it("a copy that fails after its poster was written leaves none of the poster's bytes on the disk", async () => {
  const dir = mkdtempSync(join(tmpdir(), "justus-copy-"));
  const drives = createHyperDriveStore(dir);
  try {
    const from = await drives.openOwn("from");
    const to = await drives.openOwn("to");
    await from.put("/thumbs/p1.jpg", new Uint8Array(3_000).fill(7));
    await from.put("/photos/p1.mp4", MP4, { metadata: { thumb: true, sha256: "aa" } });
    const full: Drive = {
      ...to,
      writeStream(path, options) {
        if (path.startsWith("/photos/")) throw new Error("write failed");
        return to.writeStream(path, options);
      },
    };
    const copy = await copyOwnPhoto({
      from,
      to: full,
      id: "p1",
      newId: () => "p2",
      nextAddedAt: () => 50,
      hasRoom: () => true,
      unfinished: { begin: () => {}, end: () => {} },
      cancelSwitch: createCancelSwitch(),
      findStop: () => undefined,
      log: () => {},
    });
    expect(copy).toEqual({ kind: "failed", reason: "photo: write failed" });
    // It deletes what is still here of any version of the photo, and says how much that was.
    const left = await to.clearEveryVersion?.(["p2"], { timeoutMs: 5_000 });
    expect(left).toEqual([null, { cleared: 0 }]);
  } finally {
    await drives.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

/** The copy meets the album's new drives on a slow phone, and is not over; from then on the phone is fast. */
async function stillRuns(running: { copy: Promise<unknown>; slow: Slow }) {
  const { copy, slow } = running;
  const isOver = await Promise.race([
    copy.then(() => true),
    sleep(COPY_MS / PIECES).then(() => false),
  ]);
  expect(isOver).toBe(false);
  slow.isOn = false;
}

it("a copy into an album starts again when the Admin removes somebody else", async () => {
  const { joiner, slows, joinerFolderId, removeCy } = await phonesWithCy();
  const running = await startCopy(joiner, { toFolderId: joinerFolderId, slow: slows.get("Ben") });
  await removeCy();
  await stillRuns(running);
  expect(await running.copy).toEqual([null, { copied: true }]);
  expect(await namesIn(joiner, joinerFolderId)).toEqual(["Trip.mov", "a.jpg"]);
  expect(unfinishedOn(joiner)).toEqual([]);
}, 120_000);

it("a copy out of an album starts again when the Admin removes somebody else", async () => {
  const { joiner, slows, joinerFolderId, removeCy } = await phonesWithCy();
  const slow = slows.get("Ben");
  const toFolderId = await startAlbum(joiner, "Best");
  const albums = { fromFolderId: joinerFolderId, toFolderId };
  const running = await startCopy(joiner, { ...albums, slow });
  await removeCy();
  await stillRuns(running);
  expect(await running.copy).toEqual([null, { copied: true }]);
  expect(await namesIn(joiner, toFolderId)).toEqual(["Trip.mov"]);
  expect(await namesIn(joiner, joinerFolderId)).toEqual(["Trip.mov", "a.jpg"]);
  expect(unfinishedOn(joiner)).toEqual([]);
}, 120_000);

it("a video copied again right after the Admin removed somebody else is in the album once", async () => {
  const { joiner, slows, joinerFolderId, removeCy } = await phonesWithCy();
  const toFolderId = joinerFolderId;
  const { id, fromFolderId, copy, slow } = await startCopy(joiner, {
    toFolderId,
    slow: slows.get("Ben"),
  });
  slow.isOn = false;
  expect(await copy).toEqual([null, { copied: true }]);
  // Slow again, so the first copy takes a while to reach the album's new drives.
  slow.isOn = true;
  await removeCy();
  const second = joiner.store.copyTo(id, { fromFolderId, toFolderId });
  await stillRuns({ copy: second, slow });
  const again = await second;
  await sleep(1_000);
  expect(await namesIn(joiner, joinerFolderId)).toEqual(["Trip.mov", "a.jpg"]);
  expect(again).toEqual([null, { copied: false }]);
}, 120_000);

it("a copy into an album does not wait for the old photos to be cleared, which a state that can't be saved puts off", async () => {
  let unsavedDir: string | undefined;
  function writeState(...args: Parameters<typeof writeFileSync>) {
    const path = String(args[0]);
    if (unsavedDir !== undefined && path.startsWith(join(unsavedDir, "justus.json"))) {
      throw new Error("ENOSPC: no space left on device");
    }
    writeFileSync(...args);
  }
  const { joiner, slows, joinerFolderId, removeCy } = await phonesWithCy({
    fs: { ...nodeFs, writeFileSync: writeState },
  });
  const toFolderId = await startAlbum(joiner, "Best");
  const { id, fromFolderId, copy, slow } = await startCopy(joiner, {
    toFolderId,
    slow: slows.get("Ben"),
  });
  slow.isOn = false;
  expect(await copy).toEqual([null, { copied: true }]);

  unsavedDir = joiner.storageDir;
  await removeCy();
  const again = await soon("The copy", () =>
    joiner.store.copyTo(id, { fromFolderId, toFolderId: joinerFolderId }),
  );
  expect(again).toEqual([null, { copied: true }]);
  unsavedDir = undefined;
}, 120_000);

/** Ben's phone in an album whose new drives his own video is still slowly coming to. */
async function catchingUpAlbum() {
  const album = await phonesWithCy();
  const { joiner, slows, joinerFolderId, removeCy } = album;
  const { copy, slow } = await startCopy(joiner, {
    toFolderId: joinerFolderId,
    slow: slows.get("Ben"),
  });
  slow.isOn = false;
  expect(await copy).toEqual([null, { copied: true }]);
  slow.isOn = true;
  // The video does not get there before the test is over.
  slow.pieceMs = 60_000;
  await removeCy();
  /** A copy to the album that waits for the video, and what ends it. */
  async function startWaiting() {
    const fromFolderId = await startAlbum(joiner, "Trip 2");
    const albums = { fromFolderId, toFolderId: joinerFolderId };
    let isOver = false;
    const waiting = joiner.store.copyTo("no-photo", { ...albums, jobId: "waits" }).finally(() => {
      isOver = true;
    });
    await sleep(1_000);
    expect(isOver).toBe(false);
    return { fromFolderId, waiting };
  }
  return { ...album, startWaiting };
}

it("Stop, Delete of the other album and Leave end the wait of a copy for the album's new drives", async () => {
  const { joiner, joinerFolderId, startWaiting } = await catchingUpAlbum();
  const first = await startWaiting();
  void joiner.store.cancelAddVideo("waits");
  const [stopped] = await soon("Stop", () => first.waiting);
  expect(stopped?.code).toBe(PhotoError.REQUEST_CANCELLED);

  const second = await startWaiting();
  void joiner.store.deleteAlbum(second.fromFolderId);
  const [deleted] = await soon("Delete of the other album", () => second.waiting);
  expect(deleted?.code).toBe(PhotoError.NOT_FOUND);

  const third = await startWaiting();
  void joiner.store.leaveAlbum(joinerFolderId);
  const [left] = await soon("Leave", () => third.waiting);
  expect(left).not.toBeNull();
}, 60_000);

it("being removed ends the wait of a copy for the album's new drives", async () => {
  const { admin, folderId, startWaiting } = await catchingUpAlbum();
  const { waiting } = await startWaiting();
  const { members } = await admin.store.status();
  const benKey = members.find((member: { name: string }) => member.name === "Ben")?.key ?? "";
  void admin.store.removeMember(folderId, benKey);
  const [error] = await soon("being removed", () => waiting);
  expect(error?.code).toBe(PhotoError.NOT_A_MEMBER);
}, 60_000);

it("closing the app ends the wait of a copy for the album's new drives", async () => {
  const { joiner, startWaiting } = await catchingUpAlbum();
  const { waiting } = await startWaiting();
  void joiner.store.close();
  const [error] = await soon("closing the app", () => waiting);
  expect(error).not.toBeNull();
}, 60_000);

/** From now on the phone does not get the list of people of an album it opens, as when that list comes late. */
function withholdNewLists(peer: Peer) {
  const late = { isWithheld: true };
  const seen = new WeakSet<Drive>();
  const open = peer.drives.open.bind(peer.drives);
  peer.drives.open = async (...args) => {
    const [error, drive] = await open(...args);
    if (error) return [error, null];
    if (!seen.has(drive)) {
      seen.add(drive);
      const readBytes = drive.readBytes.bind(drive);
      const readSmall = drive.readSmall.bind(drive);
      const isLate = (path: string) => late.isWithheld && path === "/members.json";
      drive.readBytes = async (path) => (isLate(path) ? undefined : readBytes(path));
      drive.readSmall = async (path, ...rest) =>
        isLate(path) ? undefined : readSmall(path, ...rest);
    }
    return [null, drive];
  };
  return late;
}

it.each(["into", "out of"])(
  "a copy %s an album ends when the album's new list does not name the phone in time",
  async (way) => {
    const { joiner, slows, joinerFolderId, removeCy } = await phonesWithCy({
      enrolmentWaitMs: 3_000,
    });
    const slow = slows.get("Ben");
    const best = way === "into" ? undefined : await startAlbum(joiner, "Best");
    const { copy } = await startCopy(joiner, {
      fromFolderId: best && joinerFolderId,
      toFolderId: best ?? joinerFolderId,
      slow,
    });
    withholdNewLists(joiner);
    await removeCy();
    const [error] = await soon("the end of the wait", () => copy);
    expect(error?.code).toBe(PhotoError.ALBUM_NOT_CHANGED);
    expect(error?.message).toBe("The album is being changed");
    // The next copy of the phone has its turn, and does not wait again.
    const next = { fromFolderId: best ?? joinerFolderId, toFolderId: joinerFolderId };
    const [again] = await soon("the next copy", () => joiner.store.copyTo("no-photo", next));
    expect(again).not.toBeNull();
    expect(unfinishedOn(joiner)).toEqual([]);
  },
  60_000,
);
