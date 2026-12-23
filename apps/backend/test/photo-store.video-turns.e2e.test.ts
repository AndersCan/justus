/** A video, photos and a Remove at the same moment on a real drive, which takes one file at a time. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vite-plus/test";
import type { VideoRequest } from "../src/video/add-video-files.ts";
import {
  albumIn,
  askToJoin,
  eventually,
  sharedAlbum,
  type Peer,
  type SyncStatus,
} from "./p2p-scenarios.ts";
import { realNet, type Net } from "./real-peers.ts";

/** Longer than one storage block, so the drive is taken from its first piece on. */
const MP4 = readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/chrome.mp4", import.meta.url)),
);
const HUNG_MS = 15_000;
const nets: Net[] = [];

afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

/** A promise and the call that resolves it. */
function createGate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

/** Holds one video open: `begun` says it is being written, and it waits there until `release`. */
function createHold() {
  const begun = createGate();
  const release = createGate();
  async function onPiece(): Promise<void> {
    begun.open();
    await release.opened;
  }
  return { begun: begun.opened, release: release.open, onPiece };
}

/** Holds the first and the second video the phone writes into drives it makes from now on. */
function holdVideoWrites(peer: Peer) {
  const first = createHold();
  const second = createHold();
  const waiting = [first, second];
  const openOwn = peer.drives.openOwn.bind(peer.drives);
  peer.drives.openOwn = async (...args) => {
    const drive = await openOwn(...args);
    const writeStream = drive.writeStream.bind(drive);
    drive.writeStream = (path, options) => {
      const writer = writeStream(path, options);
      const hold = path.endsWith(".mp4") ? waiting.shift() : undefined;
      if (!hold) return writer;
      async function write(piece: Uint8Array): Promise<void> {
        await writer.write(piece);
        await hold?.onPiece();
      }
      return { ...writer, write };
    };
    return drive;
  };
  return { first, second };
}

interface WantedVideo {
  name: string;
  sha256: string;
}

/** Puts a video and its poster in the phone's cache folder and describes them. */
function videoOn(peer: Peer, wanted: WantedVideo): VideoRequest {
  const folder = join(peer.storageDir, "cache", wanted.name);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "video.mp4");
  const poster = join(folder, "poster.jpg");
  writeFileSync(path, MP4);
  writeFileSync(poster, Buffer.from("ffd8ffe0", "hex"));
  return { path, poster, quality: "default", source: { ...wanted, size: 9_000_000 } };
}

/** An album two people share, on phones that may add videos; the first two videos on the Admin's phone are held. */
async function albumWithHeldVideo() {
  const net = await realNet();
  nets.push(net);
  const holds: Array<ReturnType<typeof holdVideoWrites>> = [];
  const videoNet: Net = {
    ...net,
    async peer(name, storageDir) {
      const peer = await net.peer(name, storageDir, { videoSwitch: "on" });
      holds.push(holdVideoWrites(peer));
      return peer;
    },
  };
  const album = await sharedAlbum(videoNet, "Ada", "Ben");
  const [held] = holds;
  if (!held) throw new Error("no phone was made");
  return { ...album, net: videoNet, ...held };
}

it("a photo add, a delete, a Remove and a second video all end while a video is being written", async () => {
  const { admin, joiner, folderId, first, second } = await albumWithHeldVideo();
  const [, old] = await admin.store.addBytes("old.jpg", new Uint8Array([212, 2, 3]), folderId);
  const { members } = await admin.store.status();
  const ben = members.find((member: SyncStatus["members"][number]) => member.name === joiner.name);

  const video = admin.store.addVideo({
    ...videoOn(admin, { name: "First.mov", sha256: "ab".repeat(32) }),
    folderId,
  });
  await first.begun;
  const work = Promise.all([
    video,
    admin.store.addBytes("new.jpg", new Uint8Array([213, 2, 3]), folderId),
    admin.store.remove(old?.id ?? "", folderId),
    admin.store.removeMember(folderId, ben?.key ?? ""),
    admin.store.addVideo({
      ...videoOn(admin, { name: "Second.mov", sha256: "cd".repeat(32) }),
      folderId,
    }),
  ]);
  // Long enough for each to stand in line behind the video.
  await new Promise((resolve) => setTimeout(resolve, 500));
  first.release();
  second.release();

  const hung = new Promise<"hung">((resolve) => setTimeout(resolve, HUNG_MS, "hung"));
  const ended = await Promise.race([work, hung]);
  // The second video waits for the Remove and goes to the album's new drive.
  expect(ended === "hung" ? ended : ended.map(([failure]) => failure?.code)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  const names = (await admin.store.list(folderId)).map((photo) => photo.name);
  expect(names.toSorted()).toEqual(["First.mov", "Second.mov", "a.jpg", "new.jpg"]);
}, 60_000);

it("a person let in between two long videos gets in, also when their key waits for the second one", async () => {
  const { net, admin, folderId, shareKey, first, second } = await albumWithHeldVideo();
  const cleo = await net.peer("Cleo");
  await askToJoin(admin, folderId, cleo);
  const { requests } = await eventually(
    () => admin.store.requests(),
    (waiting) => waiting.requests.length === 1,
    "the join request on the Admin",
  );
  const firstVideo = admin.store.addVideo({
    ...videoOn(admin, { name: "First.mov", sha256: "ab".repeat(32) }),
    folderId,
  });
  await first.begun;
  const letIn = admin.store.respond(folderId, requests[0]?.requesterKey ?? "", true, "member");
  const secondVideo = admin.store.addVideo({
    ...videoOn(admin, { name: "Second.mov", sha256: "cd".repeat(32) }),
    folderId,
  });
  // Long enough for both to stand in line behind the first video.
  await new Promise((resolve) => setTimeout(resolve, 500));
  first.release();
  expect((await firstVideo)[0]).toBeNull();
  expect((await letIn)[0]).toBeNull();
  await second.begun;

  // Longer than the 15 s the answer waits for the key, which is written after the second video.
  await new Promise((resolve) => setTimeout(resolve, 16_500));
  const early = await albumIn(cleo.store, shareKey);
  expect(early?.role === "member" && !early.pending).toBe(false);
  second.release();
  expect((await secondVideo)[0]).toBeNull();
  await eventually(
    () => albumIn(cleo.store, shareKey),
    (album) => album?.role === "member" && !album.pending,
    "Cleo's upgrade to member",
  );
}, 90_000);
