/** Two real phones that share no album become friends through a link, and one then invites the other to an album. */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import createTestnet from "hyperdht/testnet";
import { afterEach, expect, it } from "vite-plus/test";
import { openAnswers } from "../../src/adapters/peer-answer.ts";
import { createHyperDriveStore } from "../../src/adapters/hyper-drive-store.ts";
import { createHyperPeerNetwork } from "../../src/adapters/hyper-peer-network.ts";
import { createPhotoStore } from "../../src/photo-store.ts";
import { fakeStoreDeps } from "../fakes/fake-store-deps.ts";
import { makeTmpDir } from "../tmp-dirs.ts";

const WAIT = { timeout: 30_000, interval: 100 };

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  // The phones close before the network they are on.
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

interface PhoneOptions {
  bootstrap: string[];
  storageDir?: string;
  /** Names by identity, from before a restart. */
  friends?: Map<string, string>;
}

async function phoneOf(name: string, options: PhoneOptions) {
  const {
    bootstrap,
    storageDir = makeTmpDir("justus-friend-link-"),
    friends = new Map(),
  } = options;
  const drives = createHyperDriveStore(join(storageDir, "corestore"));
  const deps = fakeStoreDeps({
    storageDir,
    cacheDir: join(storageDir, "cache"),
    fs: nodeFs,
    deviceName: name,
    drives,
    isFriend: (identity) => friends.has(identity),
    addFriend(friend) {
      friends.set(friend.identity, friend.name);
      return Promise.resolve(true);
    },
    network: createHyperPeerNetwork({
      bootstrap,
      replicate: (conn) => drives.replicate(conn),
      openAnswers,
    }),
    driveOpenTimeoutMs: 10_000,
  });
  const store = createPhotoStore(deps);
  let isClosed = false;
  async function close(): Promise<void> {
    if (isClosed) return;
    isClosed = true;
    await store.close();
  }
  cleanups.push(async () => {
    await close();
    nodeFs.rmSync(storageDir, { recursive: true, force: true });
  });
  await store.ready();
  return { store, friends, links: await store.friendLinks(), storageDir, close };
}

it("makes friends without an album, and an album invite reaches the friend, also after a restart", async () => {
  const net = await createTestnet(5);
  cleanups.push(() => net.destroy());
  const { bootstrap } = net;
  const anders = await phoneOf("Anders", { bootstrap });
  const ben = await phoneOf("Ben", { bootstrap });
  const { secret, owner, name } = anders.links.link();
  ben.links.accept({ secret, owner, name });
  await expect.poll(() => [...ben.friends.values()], WAIT).toEqual(["Anders"]);
  expect([...anders.friends.values()]).toEqual(["Ben"]);
  expect(ben.links.accepted()[0]?.state).toBe("friends");

  // Nothing but the topic of the two of them can bring the phones together now.
  anders.links.renew();
  await ben.close();
  const again = await phoneOf("Ben", {
    bootstrap,
    storageDir: ben.storageDir,
    friends: ben.friends,
  });
  const [error, created] = await anders.store.createFolder("Summer house");
  if (error) throw error;
  const [benIdentity = ""] = anders.friends.keys();
  await expect
    .poll(async () => (await anders.store.offerAlbum(created.folder.id, benIdentity))[0], WAIT)
    .toBeNull();
  await expect
    .poll(async () => (await again.store.folders()).offers.map((offer) => offer.albumName), WAIT)
    .toEqual(["Summer house"]);
}, 120_000);
