/** The same photo and video added again while this phone still brings its own photos to an album's new drives, on real drives. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import type { PhotoStoreDeps } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { nodeRouteServer, type NodeRouteServer } from "./node-video-client.ts";
import { albumIn, askToJoin, eventually, sharedAlbum, type Peer } from "./p2p-scenarios.ts";
import { realNet, type Net } from "./real-peers.ts";

const MP4 = readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/chrome.mp4", import.meta.url)),
);
/** An add that waits for the photos on their way gets no answer in this time. */
const ANSWER_MS = 8_000;
const SOURCE = { name: "Trip.mov", sha256: "ab".repeat(32), size: 9_000_000 };

/** While `isHeld`, no photo or video gets onto the phone's drives; with `isFull`, each fails. `held` counts those that wait. */
interface Gate {
  isHeld: boolean;
  isFull: boolean;
  held: number;
}

const nets: Net[] = [];
const gates: Gate[] = [];
const waits: Reads[] = [];
const servers: NodeRouteServer[] = [];
afterEach(async () => {
  for (const reads of waits.splice(0)) {
    reads.silentDrive = undefined;
    reads.heldPath = undefined;
  }
  for (const gate of gates.splice(0)) gate.isHeld = false;
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gateWrites(peer: Peer): Gate {
  const gate: Gate = { isHeld: false, isFull: false, held: 0 };
  gates.push(gate);
  const gated = new WeakSet<Drive>();
  const openOwn = peer.drives.openOwn.bind(peer.drives);
  peer.drives.openOwn = async (...args) => {
    const drive: Drive = await openOwn(...args);
    if (gated.has(drive)) return drive;
    gated.add(drive);
    const writeStream = drive.writeStream.bind(drive);
    drive.writeStream = (path, options) => {
      const writer = writeStream(path, options);
      if (!path.startsWith("/photos/")) return writer;
      const write = async (piece: Uint8Array) => {
        if (gate.isHeld) gate.held += 1;
        while (gate.isHeld) await sleep(20);
        if (gate.isFull) throw new Error("ENOSPC: no space left on device");
        await writer.write(piece);
      };
      return { ...writer, write };
    };
    return drive;
  };
  return gate;
}

/** What the phone's reads of the drives it opens have to wait for. */
interface Reads {
  /** The album's list of people is not there yet. */
  isPeopleWithheld: boolean;
  /** This drive does not say which photos it has. */
  silentDrive: string | undefined;
  /** Called with what the album's list of people or of earlier drives says, before the phone gets it. */
  onRecord: ((path: string, text: string) => void) | undefined;
  /** Reads of this path wait. */
  heldPath: string | undefined;
}

function gateReads(peer: Peer): Reads {
  const reads: Reads = {
    isPeopleWithheld: false,
    silentDrive: undefined,
    onRecord: undefined,
    heldPath: undefined,
  };
  waits.push(reads);
  const gated = new WeakSet<Drive>();
  const open = peer.drives.open.bind(peer.drives);
  async function record(path: string, read: () => Promise<Uint8Array | string | null | undefined>) {
    while (reads.heldPath === path) await sleep(20);
    if (reads.isPeopleWithheld && path === "/members.json") return undefined;
    const answer = await read();
    if (path === "/members.json" || path === "/earlier.json") {
      reads.onRecord?.(path, answer ? Buffer.from(answer).toString() : "");
    }
    return answer;
  }
  peer.drives.open = async (...args) => {
    const [error, drive] = await open(...args);
    if (error) return [error, null];
    if (gated.has(drive)) return [null, drive];
    gated.add(drive);
    const readBytes = drive.readBytes.bind(drive);
    const readSmall = drive.readSmall.bind(drive);
    const list = drive.list.bind(drive);
    Object.assign(drive, {
      readBytes: (path: string) => record(path, () => readBytes(path)),
      readSmall: (...asked: Parameters<Drive["readSmall"]>) =>
        record(asked[0], () => readSmall(...asked)),
      async *list(...asked: Parameters<Drive["list"]>) {
        while (reads.silentDrive === drive.key && asked[0] === "/photos") await sleep(20);
        yield* list(...asked);
      },
    });
    return [null, drive];
  };
  return reads;
}

async function addPhotoOf(peer: Peer, folderId: string) {
  const [error, photo] = await peer.store.addBytes(
    "P.jpg",
    new Uint8Array(200_000).fill(1),
    folderId,
  );
  if (error) throw error;
  return photo;
}

function addVideoOf(peer: Peer, folderId: string) {
  const folder = join(peer.storageDir, "cache", "video");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "video.mp4");
  const poster = join(folder, "poster.jpg");
  writeFileSync(path, MP4);
  writeFileSync(poster, Buffer.from("ffd8ffe0", "hex"));
  return peer.store.addVideo({ path, poster, quality: "default", source: SOURCE, folderId });
}

async function photosIn(peer: Peer, folderId: string) {
  const photos = await peer.store.list({ all: true });
  return photos.filter((photo) => photo.folderId === folderId && photo.name !== "a.jpg");
}

async function namesIn(peer: Peer, folderId: string): Promise<string[]> {
  return (await photosIn(peer, folderId)).map((photo) => photo.name).toSorted();
}

/** The photo as Ben's list has it. A list made while the album's drives are being opened lacks it; the next one has it. */
async function listedPhoto(ben: Peer, options: { benAlbum: string; id: string }) {
  const listed = await eventually(
    async () => (await photosIn(ben, options.benAlbum)).find((own) => own.id === options.id),
    (own) => own !== undefined,
    "Ben's photo in his list",
    30_000,
  );
  if (!listed) throw new Error("Ben's photo is not in his list");
  return listed;
}

interface FollowOptions {
  isListLate?: boolean;
  /** Runs once Ben may add, while the phone still reads the album's lists and has not begun to bring his photos. */
  beforeCatchUp?: (ben: Peer, options: { benAlbum: string; gate: Gate }) => Promise<void>;
}

/** Ada removed Cy. Ben, with a photo and a video of his own in the album, has its new drives; both are held on their way there. */
async function followWithOwnPhotos(follow: FollowOptions = {}) {
  const net = await realNet();
  nets.push(net);
  const gateOf = new Map<string, Gate>();
  const videoNet: Net = {
    ...net,
    async peer(name, storageDir) {
      const routes = await nodeRouteServer();
      servers.push(routes);
      const server = Object.assign(new FakeLoopbackServer(), {
        origin: async () => routes.origin,
        registerRoute: routes.registerRoute,
      }) as unknown as PhotoStoreDeps["server"];
      const options = { videoSwitch: "on" as const, server };
      const peer = await net.peer(name, storageDir, options);
      gateOf.set(name, gateWrites(peer));
      return peer;
    },
  };
  const {
    admin,
    joiner: ben,
    folderId,
    joinerFolderId,
  } = await sharedAlbum(videoNet, "Ada", "Ben");
  const cy = await videoNet.peer("Cy");
  await askToJoin(admin, folderId, cy);
  const { requests } = await eventually(
    () => admin.store.requests(),
    (answer) => answer.requests.length === 1,
    "Cy's request",
  );
  const [refused] = await admin.store.respond(
    folderId,
    requests[0]?.requesterKey ?? "",
    true,
    "member",
  );
  if (refused) throw refused;
  const album = async (peer: Peer, id: string) =>
    (await peer.store.folders()).folders.find((folder) => folder.id === id);
  const oldKey = (await album(admin, folderId))?.shareKey ?? "";
  await eventually(
    () => albumIn(cy.store, oldKey),
    (folder) => folder?.role === "member" && !folder.pending,
    "Cy in the album",
  );
  const gate = gateOf.get("Ben");
  if (!gate) throw new Error("Ben's drives have no gate");
  const photo = await addPhotoOf(ben, joinerFolderId);
  const [error, video] = await addVideoOf(ben, joinerFolderId);
  if (error) throw error;
  const reads = gateReads(ben);
  reads.isPeopleWithheld = follow.isListLate ?? false;
  gate.isHeld = true;
  const { members } = await admin.store.status();
  const member = members.find((person: { name: string }) => person.name === "Cy");
  const [failed] = await admin.store.removeMember(folderId, member?.key ?? "");
  if (failed) throw failed;
  await eventually(
    () => album(ben, joinerFolderId),
    (folder) => folder !== undefined && folder.shareKey !== oldKey,
    "Ben on the album's new drives",
    60_000,
  );
  if (follow.isListLate) {
    expect((await album(ben, joinerFolderId))?.role).toBe("reader");
    if (follow.beforeCatchUp) {
      reads.onRecord = (path) => {
        if (path === "/members.json") reads.heldPath = "/earlier.json";
      };
    }
    reads.isPeopleWithheld = false;
    // A new file on the Admin's drive makes the phone read its lists again.
    await admin.store.addBytes("a.jpg", new Uint8Array([7, 7, 7]), folderId);
  }
  if (follow.beforeCatchUp) {
    await eventually(
      () => album(ben, joinerFolderId),
      (folder) => folder?.role === "member",
      "Ben may add",
      30_000,
    );
    expect(gate.held).toBe(0);
    await follow.beforeCatchUp(ben, { benAlbum: joinerFolderId, gate });
    reads.onRecord = undefined;
    reads.heldPath = undefined;
  }
  await eventually(
    () => album(ben, joinerFolderId),
    (folder) => folder?.role === "member" && (gate.held > 0 || !gate.isHeld),
    "Ben's own photos on their way",
    30_000,
  );
  return { admin, ben, folderId, benAlbum: joinerFolderId, gate, reads, photo, video };
}

async function bytesAt(url: string): Promise<number> {
  return (await (await fetch(url)).arrayBuffer()).byteLength;
}

/** Adds both again. `isSoon`: answered while everything else was still on its way. */
async function addBothAgain(ben: Peer, options: { benAlbum: string; gate: Gate }) {
  const { benAlbum, gate } = options;
  const adding = Promise.all([addPhotoOf(ben, benAlbum), addVideoOf(ben, benAlbum)]);
  const isSoon = await Promise.race([adding.then(() => true), sleep(ANSWER_MS).then(() => false)]);
  // The bytes behind the answer load while the photo is still on its way.
  const shown = isSoon ? await adding.then(([photo]) => bytesAt(photo.url)) : undefined;
  gate.isHeld = false;
  const [photo, [refused]] = await adding;
  return { photo, refused, isSoon, shown };
}

it.each([{ isListLate: false }, { isListLate: true }])(
  "added again on the way to the new drives, both are there once: %o",
  async (options) => {
    const { admin, ben, folderId, benAlbum, gate, photo, video } =
      await followWithOwnPhotos(options);
    const listed = await listedPhoto(ben, { benAlbum, id: photo.id });
    // Still the one on the drive the album left: it is held on its way to the new one.
    expect(listed.member.key).toBe(photo.member.key);
    const again = await addBothAgain(ben, { benAlbum, gate });
    // Everything is on the new drive once the list says both are this phone's.
    const settled = await eventually(
      () => photosIn(ben, benAlbum),
      (photos) => photos.length >= 2 && photos.every((own) => own.mine),
      "both on Ben's new drive",
      30_000,
    );
    await sleep(1_000);
    expect(await namesIn(ben, benAlbum)).toEqual(["P.jpg", "Trip.mov"]);
    expect(settled.map((own) => own.id).toSorted()).toEqual([photo.id, video.id].toSorted());
    expect(again.refused?.code).toBe(PhotoError.VIDEO_DUPLICATE);
    expect(again.isSoon).toBe(true);
    // The page puts the answer in the place of the photo it lists.
    expect(again.photo).toMatchObject({ id: photo.id, url: listed.url, folderId: benAlbum });
    expect(again.shown).toBe(200_000);
    // And once more now that they have arrived.
    expect((await addPhotoOf(ben, benAlbum)).id).toBe(photo.id);
    expect((await addVideoOf(ben, benAlbum))[0]?.code).toBe(PhotoError.VIDEO_DUPLICATE);
    await eventually(
      () => namesIn(admin, folderId),
      (names) => names.join() === "P.jpg,Trip.mov",
      "both once in Ada's album",
      30_000,
    );
  },
  120_000,
);

it("both stay in the album when the phone is full before they arrive, and can be added again", async () => {
  const { ben, benAlbum, gate, photo } = await followWithOwnPhotos();
  gate.isFull = true;
  const again = await addBothAgain(ben, { benAlbum, gate });
  expect(again.photo.id).toBe(photo.id);
  expect(again.refused?.code).toBe(PhotoError.VIDEO_DUPLICATE);
  await sleep(1_000);
  expect(await namesIn(ben, benAlbum)).toEqual(["P.jpg", "Trip.mov"]);
  gate.isFull = false;
  await addPhotoOf(ben, benAlbum);
  expect((await addVideoOf(ben, benAlbum))[0]).toBeNull();
  expect(await namesIn(ben, benAlbum)).toEqual(["P.jpg", "Trip.mov"]);
}, 120_000);

it("both are listed once at every moment while the Admin takes the drive they came from off the album", async () => {
  const { ben, benAlbum, gate, reads, photo } = await followWithOwnPhotos();
  await listedPhoto(ben, { benAlbum, id: photo.id });
  const oldKey = photo.member.key;
  let isDropped = false;
  reads.onRecord = (path, text) => {
    if (isDropped || path !== "/earlier.json" || text.includes(oldKey)) return;
    isDropped = true;
    // The phone knows, and still has the drive open.
    reads.heldPath = "/members.json";
  };
  // Lists that began before the phone knew, and are not done.
  reads.silentDrive = oldKey;
  gate.isHeld = false;
  const lists: Promise<string[]>[] = [];
  const deadline = Date.now() + 60_000;
  while (!isDropped && Date.now() < deadline) {
    lists.push(namesIn(ben, benAlbum));
    await sleep(200);
  }
  expect(isDropped).toBe(true);
  lists.push(namesIn(ben, benAlbum));
  await sleep(100);
  reads.silentDrive = undefined;
  await sleep(100);
  reads.heldPath = undefined;
  for (const names of await Promise.all(lists)) expect(names).toEqual(["P.jpg", "Trip.mov"]);
}, 120_000);

it("added again before the phone begins to bring them, both are there once", async () => {
  let again: Awaited<ReturnType<typeof addBothAgain>> | undefined;
  const { ben, benAlbum, photo, video } = await followWithOwnPhotos({
    isListLate: true,
    beforeCatchUp: async (...args) => {
      again = await addBothAgain(...args);
    },
  });
  const settled = await eventually(
    () => photosIn(ben, benAlbum),
    (photos) => photos.length >= 2 && photos.every((own) => own.mine),
    "both on Ben's new drive",
    30_000,
  );
  expect(settled.map((own) => own.id).toSorted()).toEqual([photo.id, video.id].toSorted());
  expect(again?.photo.id).toBe(photo.id);
  expect(again?.refused?.code).toBe(PhotoError.VIDEO_DUPLICATE);
}, 120_000);

it("not added while the drive they come from does not say what it has", async () => {
  const { ben, benAlbum, gate, reads, photo } = await followWithOwnPhotos();
  await listedPhoto(ben, { benAlbum, id: photo.id });
  reads.silentDrive = photo.member.key;
  await expect(addPhotoOf(ben, benAlbum)).rejects.toMatchObject({
    code: PhotoError.ALBUM_NOT_CHANGED,
  });
  expect((await addVideoOf(ben, benAlbum))[0]?.code).toBe(PhotoError.ALBUM_NOT_CHANGED);
  reads.silentDrive = undefined;
  expect((await addPhotoOf(ben, benAlbum)).id).toBe(photo.id);
  gate.isHeld = false;
  await eventually(
    () => photosIn(ben, benAlbum),
    (photos) => photos.length >= 2 && photos.every((own) => own.mine),
    "both on Ben's new drive",
    30_000,
  );
  expect(await namesIn(ben, benAlbum)).toEqual(["P.jpg", "Trip.mov"]);
}, 120_000);
