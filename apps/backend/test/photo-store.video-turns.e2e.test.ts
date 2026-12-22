/** A video, photos and a Remove at the same moment on a real drive, which takes one file at a time. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import type { VideoRequest } from "../src/video/add-video-files.ts";
import { sharedAlbum, type Peer, type SyncStatus } from "./p2p-scenarios.ts";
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

/** Holds the first video open in each drive the phone makes from now on: `begun` says it is being written. */
function holdVideoWrites(peer: Peer) {
  const begun = createGate();
  const release = createGate();
  const openOwn = peer.drives.openOwn.bind(peer.drives);
  peer.drives.openOwn = async (...args) => {
    const drive = await openOwn(...args);
    const writeStream = drive.writeStream.bind(drive);
    drive.writeStream = (path, options) => {
      const writer = writeStream(path, options);
      const write = async (piece: Uint8Array) => {
        await writer.write(piece);
        begun.open();
        await release.opened;
      };
      return path.endsWith(".mp4") ? { ...writer, write } : writer;
    };
    return drive;
  };
  return { begun: begun.opened, release: release.open };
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

it("a photo add, a delete, a Remove and a second video all end while a video is being written", async () => {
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
  const { admin, joiner, folderId } = await sharedAlbum(videoNet, "Ada", "Ben");
  const [hold] = holds;
  const [, old] = await admin.store.addBytes("old.jpg", new Uint8Array([212, 2, 3]), folderId);
  const { members } = await admin.store.status();
  const ben = members.find((member: SyncStatus["members"][number]) => member.name === joiner.name);

  const video = admin.store.addVideo({
    ...videoOn(admin, { name: "First.mov", sha256: "ab".repeat(32) }),
    folderId,
  });
  await hold?.begun;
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
  hold?.release();

  const hung = new Promise<"hung">((resolve) => setTimeout(resolve, HUNG_MS, "hung"));
  const ended = await Promise.race([work, hung]);
  // The second video was meant for the drive the Remove left.
  expect(ended === "hung" ? ended : ended.map(([failure]) => failure?.code)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    PhotoError.ALBUM_NOT_CHANGED,
  ]);
  const names = (await admin.store.list(folderId)).map((photo) => photo.name);
  expect(names.toSorted()).toEqual(["First.mov", "a.jpg", "new.jpg"]);
}, 60_000);
