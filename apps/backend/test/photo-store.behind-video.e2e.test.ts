/** Changes that wait while a video is written, so the page must wait for them as long as for the video. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vite-plus/test";
import { sharedAlbum, type Peer, type SyncStatus } from "./p2p-scenarios.ts";
import { realNet, type Net } from "./real-peers.ts";

/** Longer than one storage block, so the drive is taken from its first piece on. */
const MP4 = readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/chrome.mp4", import.meta.url)),
);
const nets: Net[] = [];

afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

/** Holds each video the phone writes from now on, after its first piece, until `release`. */
function holdVideoWrites(peer: Peer) {
  const begun = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const openOwn = peer.drives.openOwn.bind(peer.drives);
  peer.drives.openOwn = async (...args) => {
    const drive = await openOwn(...args);
    const writeStream = drive.writeStream.bind(drive);
    drive.writeStream = (path, options) => {
      const writer = writeStream(path, options);
      const write = async (piece: Uint8Array) => {
        await writer.write(piece);
        begun.resolve();
        await released.promise;
      };
      return path.endsWith(".mp4") ? { ...writer, write } : writer;
    };
    return drive;
  };
  return { begun: begun.promise, release: released.resolve };
}

/** Starts adding a video to the album and comes back while its first piece is held. */
async function startVideo(peer: Peer, folderId: string) {
  const folder = join(peer.storageDir, "cache", "held");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "video.mp4");
  const poster = join(folder, "poster.jpg");
  writeFileSync(path, MP4);
  writeFileSync(poster, Buffer.from("ffd8ffe0", "hex"));
  const source = { name: "Held.mov", sha256: "ab".repeat(32), size: 9_000_000 };
  return peer.store.addVideo({ path, poster, quality: "default", source, folderId });
}

type Phone = { peer: Peer; folderId: string; otherKey: string };

/** Adds a photo of its own to the album. */
function addPhoto(phone: Phone) {
  const path = join(phone.peer.storageDir, "cache", "photo.jpg");
  writeFileSync(path, Buffer.from("ffd8ffe001", "hex"));
  return phone.peer.store.add(path, "photo.jpg", phone.folderId);
}

const changes: Array<[string, "admin" | "joiner", (phone: Phone) => Promise<unknown[]>]> = [
  [
    "makeViewer",
    "admin",
    ({ peer, folderId, otherKey }) => peer.store.makeViewer(folderId, otherKey),
  ],
  ["add", "admin", addPhoto],
  ["setName", "admin", ({ peer }) => peer.store.setName("Ada Two")],
  [
    "setCover",
    "admin",
    ({ peer, folderId, otherKey }) =>
      peer.store.setCover({ folderId, cover: `${otherKey}:Pm4rT8xy` }),
  ],
  [
    "report",
    "admin",
    ({ peer, folderId, otherKey }) =>
      peer.store.report({ folderId, about: { driveKey: otherKey }, reason: "other" }),
  ],
  ["deleteAlbum", "admin", ({ peer, folderId }) => peer.store.deleteAlbum(folderId)],
  ["leaveAlbum", "joiner", ({ peer, folderId }) => peer.store.leaveAlbum(folderId)],
];

it.each(changes)(
  "%s waits for the video that is being written",
  async (_name, who, change) => {
    const net = await realNet();
    nets.push(net);
    const holds = new Map<Peer, ReturnType<typeof holdVideoWrites>>();
    const videoNet: Net = {
      ...net,
      async peer(name, storageDir) {
        const peer = await net.peer(name, storageDir);
        holds.set(peer, holdVideoWrites(peer));
        return peer;
      },
    };
    const album = await sharedAlbum(videoNet, "Ada", "Ben");
    const { members } = await album.admin.store.status();
    const phone: Phone = {
      peer: album[who],
      folderId: who === "admin" ? album.folderId : album.joinerFolderId,
      otherKey:
        members.find((member: SyncStatus["members"][number]) => member.name === album.joiner.name)
          ?.key ?? "",
    };
    const hold = holds.get(phone.peer);
    const video = startVideo(phone.peer, phone.folderId);
    await hold?.begun;

    let ended = false;
    const changed = change(phone).finally(() => {
      ended = true;
    });
    // A change that does not wait ends meanwhile, so the pause is long enough.
    await phone.peer.store.createFolder("Next");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(ended).toBe(false);

    hold?.release();
    const [failure] = await changed;
    expect(failure).toBeNull();
    await video;
  },
  60_000,
);
