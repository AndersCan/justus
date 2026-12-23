/** An album of real phones with videos on, each playing through its own real backend route. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PhotoStoreDeps } from "../src/photo-store.ts";
import type { VideoRequest } from "../src/video/add-video-files.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { nodeRouteServer, type NodeRouteServer } from "./node-video-client.ts";
import { albumIn, sharedAlbum, type Peer, type SyncStatus } from "./p2p-scenarios.ts";
import { eventually, realNet, type Net } from "./real-peers.ts";

/** Longer than one storage block, so the drive is taken from its first piece on. */
export const MP4 = readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/chrome.mp4", import.meta.url)),
);
const nets: Net[] = [];
/** What each phone's videos are played through. */
export const servers = new Map<string, NodeRouteServer>();

/** Turns off every phone of the test. */
export async function closeAlbums(): Promise<void> {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
  await Promise.all([...servers.values()].map((server) => server.close()));
  servers.clear();
}

type PeerOptions = Parameters<Net["peer"]>[2];

interface WantedVideo {
  name: string;
  folderId: string;
  /** Two hex digits: videos with the same ones come from the same picked file. */
  source?: string;
}

/** Puts a video and its poster in the phone's cache folder and describes them. */
export function videoOn(peer: Peer, wanted: WantedVideo): VideoRequest {
  const { name, folderId, source = "ab" } = wanted;
  const folder = join(peer.storageDir, "cache", name);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "video.mp4");
  const poster = join(folder, "poster.jpg");
  writeFileSync(path, MP4);
  writeFileSync(poster, Buffer.from("ffd8ffe0", "hex"));
  const picked = { name, sha256: source.repeat(32), size: 9_000_000 };
  return { path, poster, folderId, quality: "default", source: picked };
}

/** Phones with videos on that `closeAlbums` turns off, each run through `prepare` when it starts. */
export async function albumNet(prepare: (peer: Peer) => void = () => {}): Promise<Net> {
  const real = await realNet();
  nets.push(real);
  return {
    ...real,
    async peer(name, storageDir) {
      const routes = await nodeRouteServer();
      servers.set(name, routes);
      const server = Object.assign(new FakeLoopbackServer(), {
        origin: async () => routes.origin,
        registerRoute: routes.registerRoute,
      }) as unknown as PhotoStoreDeps["server"];
      const peer = await real.peer(name, storageDir, { videoSwitch: "on", server } as PeerOptions);
      prepare(peer);
      return peer;
    },
  };
}

/** An album of Ada's with Ben and Cy in it, all with videos on. */
export async function albumOfThree(prepare: (peer: Peer) => void = () => {}) {
  const net = await albumNet(prepare);
  const { admin, joiner, folderId, joinerFolderId } = await sharedAlbum(net, "Ada", "Ben");
  const { peer: third, folderId: thirdFolderId } = await joinAlbum({ net, admin, name: "Cy" });
  return { net, admin, joiner, third, folderId, joinerFolderId, thirdFolderId };
}

interface JoinOptions {
  net: Net;
  admin: Peer;
  name: string;
}

/** One more Collaborator in the Admin's first album. */
export async function joinAlbum(options: JoinOptions) {
  const { net, admin, name } = options;
  const peer = await net.peer(name);
  const { folders } = await admin.store.folders();
  const { identityDrive } = admin.store.debugState() as { identityDrive: string };
  await peer.store.ask({ code: folders[0]?.invite?.code ?? "", owner: identityDrive });
  const { requests } = await eventually(
    () => admin.store.requests(),
    (waiting) => waiting.requests.length === 1,
    `${name}'s request on the Admin's phone`,
  );
  await admin.store.respond(folders[0]?.id ?? "", requests[0]?.requesterKey ?? "", true, "member");
  const album = await eventually(
    () => albumIn(peer.store, folders[0]?.shareKey ?? ""),
    (found) => found?.role === "member" && !found.pending,
    `${name} in the album`,
  );
  return { peer, folderId: album?.id ?? "" };
}

export async function namesOn(peer: Peer): Promise<string[]> {
  const photos = await peer.store.list({ all: true });
  return photos.map((photo) => photo.name).toSorted();
}

export function untilLists(peer: Peer, names: string[]): Promise<string[]> {
  const isSame = (found: string[]) => found.join() === names.join();
  return eventually(() => namesOn(peer), isSame, `${peer.name} lists ${names.join()}`, 20_000);
}

export async function keyOf(admin: Peer, name: string): Promise<string> {
  const { members } = await admin.store.status();
  const found = members.find((member: SyncStatus["members"][number]) => member.name === name);
  return found?.key ?? "";
}

/** The videos a phone lists, whether it says it has them, and whether they play to the end. */
export async function playable(peer: Peer) {
  const photos = await peer.store.list({ all: true });
  const videos = photos.filter((photo) => photo.video);
  return Promise.all(
    videos.map(async ({ name, url, holders }) => {
      const answer = await servers.get(peer.name)?.get(new URL(url).pathname);
      return {
        name,
        isHere: holders?.kind === "inAlbum" && holders.here,
        isWhole: answer !== undefined && MP4.equals(answer.body),
      };
    }),
  );
}
