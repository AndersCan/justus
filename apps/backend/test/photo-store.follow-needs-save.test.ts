/** A phone whose storage is full while its album moves to a new key: it follows once it can save that. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { moveAlbum } from "./fakes/move-album.ts";

type Hub = ReturnType<typeof createFakeHub>;
type Store = ReturnType<typeof createPhotoStore>;

interface PhoneOptions {
  deviceName: string;
}

function phone(hub: Hub, options: PhoneOptions) {
  const { deviceName } = options;
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  return { deps, store: createPhotoStore(deps) };
}

async function keyOn(store: Store) {
  return (await store.folders()).folders[0]?.shareKey;
}

async function namesOn(store: Store) {
  return (await store.list({ all: true })).map(({ name }) => name);
}

it.each([
  { when: "before it asked to follow", isFullAt: () => true },
  { when: "after it asked to follow", isFullAt: (saved: string) => saved.includes("replaces") },
])(
  "follows the move after a restart when its storage was full $when",
  async ({ isFullAt }) => {
    const hub = createFakeHub();
    const [ada, ben] = [phone(hub, { deviceName: "Ada" }), phone(hub, { deviceName: "Ben" })];
    await Promise.all([ada.store.ready(), ben.store.ready()]);
    const [, created] = await ada.store.createFolder("Trip");
    const { id: folderId = "", shareKey = "" } = created?.folder ?? {};
    await joinThroughAsk(ada.store, folderId, ben.store, shareKey);

    // Ben's storage is full: nothing about his albums can be saved.
    const write = ben.deps.fs.writeFileSync.bind(ben.deps.fs);
    const stateFile = join(ben.deps.storageDir, "justus.json");
    let failed = 0;
    ben.deps.fs.writeFileSync = (file: string, ...rest: unknown[]) => {
      const isFull = isFullAt(ben.deps.fs.readFileSync(stateFile, "utf8"));
      if (isFull && file.startsWith(stateFile)) {
        failed++;
        throw new Error("ENOSPC");
      }
      return write(file, ...rest);
    };
    const newKey = await moveAlbum(ada, { folderId });
    await expect.poll(() => failed, { timeout: 10_000 }).toBeGreaterThan(0);
    // Long enough for a phone that does not wait for its save to be on the new key.
    await new Promise<void>((resolve) => setTimeout(resolve, 3_000));
    await ben.store.close();

    ben.deps.fs.writeFileSync = write;
    const again = createPhotoStore(restarted(ben.deps));
    await again.ready();
    await expect.poll(() => keyOn(again), { timeout: 15_000 }).toBe(newKey);
    const [addErr] = await ada.store.addBytes("later.png", new Uint8Array([1, 2, 3]), folderId);
    expect(addErr).toBeNull();
    await expect.poll(() => namesOn(again), { timeout: 10_000 }).toEqual(["later.png"]);
    await Promise.all([ada.store.close(), again.close()]);
  },
  60_000,
);
