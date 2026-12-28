/** A photo over the limit in someone else's drive, between two real phones. */
import { readdirSync, statSync, type Dirent } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { writeVideo } from "./contracts/video-media.contract.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { eventually, sharedAlbum, type Net, type Peer } from "./p2p-scenarios.ts";
import { realNet } from "./real-peers.ts";
import { smallPhoto } from "./small-photo.ts";

const MB = 1024 * 1024;
const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

/** Bytes this phone's files take on the disk. */
function diskUse(peer: Peer): number {
  const entries: Dirent[] = readdirSync(peer.storageDir, { withFileTypes: true, recursive: true });
  const files = entries.filter((entry) => entry.isFile());
  return files.reduce(
    (sum, { parentPath, name }) => sum + statSync(join(parentPath, name)).blocks * 512,
    0,
  );
}

it("opening a photo over the limit fetches nothing of it, and a photo within it opens", async () => {
  const real = await realNet();
  nets.push(real);
  const servers = new Map<string, FakeLoopbackServer>();
  const net: Net = {
    ...real,
    peer(name, storageDir, options) {
      const server = new FakeLoopbackServer();
      servers.set(name, server);
      return real.peer(name, storageDir, { ...options, server } as typeof options);
    },
  };
  const { admin, joiner, folderId, shareKey } = await sharedAlbum(net);
  const [openErr, drive] = await admin.drives.open(shareKey, {
    timeoutMs: 5_000,
    albumKey: admin.albumKeyOf(shareKey),
  });
  if (openErr) throw openErr;
  await writeVideo(drive, { path: "/photos/huge.jpg", data: new Uint8Array(60 * MB).fill(7) });
  const smallBytes = new Uint8Array(3 * MB);
  smallBytes.set(smallPhoto());
  expect((await admin.store.addBytes("small.jpg", smallBytes, folderId))[0]).toBeNull();

  const photos = await eventually(
    () => joiner.store.list({ all: true }),
    (list) => list.length === 3,
    "the joiner lists all photos",
  );
  function load(isIt: (photo: (typeof photos)[number]) => boolean) {
    const photo = photos.find(isIt);
    const server = servers.get("Desktop");
    if (!photo || !server) throw new Error("photo not listed");
    return server.getForTest(new URL(photo.url).pathname);
  }
  const before = diskUse(joiner);
  expect((await load((photo) => photo.id === "huge")).status).toBe(502);
  // Longer than the rest of it takes to arrive here.
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expect(diskUse(joiner) - before).toBeLessThan(2 * MB);

  const small = await load((photo) => photo.name === "small.jpg");
  expect(small.status).toBe(200);
  expect(small.body.byteLength).toBe(3 * MB);
}, 90_000);
