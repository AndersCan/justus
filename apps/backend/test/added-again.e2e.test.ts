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
const servers: NodeRouteServer[] = [];
afterEach(async () => {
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

/** While `isWithheld`, the phone does not get the list of people of an album it opens. */
function withholdNewLists(peer: Peer) {
  const late = { isWithheld: true };
  const seen = new WeakSet<Drive>();
  const open = peer.drives.open.bind(peer.drives);
  peer.drives.open = async (...args) => {
    const [error, drive] = await open(...args);
    if (error) return [error, null];
    if (seen.has(drive)) return [null, drive];
    seen.add(drive);
    const readBytes = drive.readBytes.bind(drive);
    const readSmall = drive.readSmall.bind(drive);
    const isLate = (path: string) => late.isWithheld && path === "/members.json";
    drive.readBytes = async (path) => (isLate(path) ? undefined : readBytes(path));
    drive.readSmall = async (path, ...rest) =>
      isLate(path) ? undefined : readSmall(path, ...rest);
    return [null, drive];
  };
  return late;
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

interface FollowOptions {
  isListLate?: boolean;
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
  const late = follow.isListLate ? withholdNewLists(ben) : undefined;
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
  if (late) {
    expect((await album(ben, joinerFolderId))?.role).toBe("reader");
    late.isWithheld = false;
    // A new file on the Admin's drive makes the phone read its lists again.
    await admin.store.addBytes("a.jpg", new Uint8Array([7, 7, 7]), folderId);
  }
  await eventually(
    () => album(ben, joinerFolderId),
    (folder) => folder?.role === "member" && gate.held > 0,
    "Ben's own photos on their way",
    30_000,
  );
  return { admin, ben, folderId, benAlbum: joinerFolderId, gate, photo, video };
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
    const listed = (await photosIn(ben, benAlbum)).find((own) => own.id === photo.id);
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
    expect(again.photo).toMatchObject({ id: photo.id, url: listed?.url, folderId: benAlbum });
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
