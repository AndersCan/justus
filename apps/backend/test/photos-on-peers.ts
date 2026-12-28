/** Real phones that open their photos through a server the test can ask. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { type Net, realNet } from "./real-peers.ts";
import { smallPhoto } from "./small-photo.ts";

/** Longer than one storage block, like a real display copy. */
const DISPLAY = Buffer.concat([smallPhoto(), Buffer.alloc(200_000, "display")]);
const NAME = "pic.jpg";

export async function netWithPhotos() {
  const real = await realNet();
  const servers = new Map<string, FakeLoopbackServer>();
  const net: Net = {
    ...real,
    peer(name, storageDir) {
      const server = new FakeLoopbackServer();
      servers.set(name, server);
      return real.peer(name, storageDir, { server } as never);
    },
  };
  /** Opens the photo of {@link addPhoto} on `peer`: true once every byte is there. */
  async function hasPhoto(peer: Peer): Promise<boolean> {
    const photo = (await peer.store.list({ all: true })).find(({ name }) => name === NAME);
    if (photo === undefined || photo.url === "") return false;
    const answer = await servers.get(peer.name)?.getForTest(new URL(photo.url).pathname);
    return answer?.status === 200 && answer.body.equals(DISPLAY);
  }
  return { net, hasPhoto };
}

export async function addPhoto(admin: Peer, folderId: string): Promise<void> {
  const display = join(admin.storageDir, "cache", NAME);
  const thumb = join(admin.storageDir, "cache", "thumb.jpg");
  writeFileSync(display, DISPLAY);
  writeFileSync(thumb, Buffer.concat([smallPhoto(), Buffer.alloc(9_000, "thumb")]));
  const [error] = await admin.store.add(display, NAME, folderId, { thumb });
  if (error) throw error;
}
