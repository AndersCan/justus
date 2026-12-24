/** The drives of a move that did not finish are deleted: at once when it failed, at the next start when the app was killed. */
import { describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
import type { P2pEvent } from "../src/p2p-log.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { moveAlbum, startMove } from "./fakes/move-album.ts";

/** Ada's album with Ben and one photo in it. */
async function album() {
  const hub = createFakeHub();
  const events: P2pEvent[] = [];
  function phone(deviceName: string) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const server = new FakeLoopbackServer();
    return fakeStoreDeps({
      hub,
      node,
      deviceName,
      server,
      log: (event: P2pEvent) => events.push(event),
    });
  }
  const deps = phone("Ada");
  const targets: Drive[] = [];
  /** Notes each new drive the move opens. */
  function seesTargets({ drives }: typeof deps): void {
    const openOwn = drives.openOwn.bind(drives);
    drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
      const drive = await openOwn(...args);
      const isNew = targets.every(({ key }) => key !== drive.key);
      if (args[0]?.includes("/m1-") && isNew) targets.push(drive);
      return drive;
    };
  }
  const ada = { deps, store: createPhotoStore(deps) };
  const ben = createPhotoStore(phone("Ben"));
  await ada.store.ready();
  await ben.ready();
  const created = await ada.store.createFolder("Trip");
  const { id: folderId, shareKey } = created[1]!.folder;
  await joinAsMember(ada.store, folderId, ben, shareKey);
  const file = join(deps.cacheDir, "one.jpg");
  deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  expect((await ada.store.add(file, "one.jpg", folderId))[0]).toBeNull();
  const marks = () =>
    deps.fs
      .readdirSync(deps.storageDir)
      .filter((name: unknown) => String(name).startsWith("unfinished"));
  const filesOn = (key: string) => deps.node.replicas.get(key)?.files.size ?? 0;
  const keyOf = async (store: typeof ben) => (await store.folders()).folders[0]?.shareKey;
  const until = async (done: () => boolean) => {
    for (let tries = 0; tries < 200 && !done(); tries++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }
  };
  const heard = (name: string) => events.some(({ event }) => event === name);
  return { ada, ben, folderId, targets, seesTargets, marks, filesOn, keyOf, until, heard };
}

describe("a move that does not finish", () => {
  it("leaves nothing behind when it fails after the copy, and the next start moves the album", async () => {
    const { ada, ben, folderId, targets, seesTargets, marks, filesOn, keyOf, until, heard } =
      await album();
    const before = await startMove(ada, {
      folderId,
      prepare(deps) {
        seesTargets(deps);
        const open = deps.drives.open.bind(deps.drives);
        deps.drives.open = async (...args: Parameters<typeof open>) => {
          if (args[0] !== targets[0]?.key) return open(...args);
          deps.drives.open = open;
          return [new Error("not ready"), null];
        };
      },
    });
    await until(() => heard("albumKey.moveFailed"));
    expect(heard("albumKey.moveFailed")).toBe(true);
    // One for the album, one for the photos of the Admin from before.
    expect(targets.map(({ key }) => filesOn(key))).toEqual([0, 0]);
    expect(marks()).toEqual([]);
    expect(await keyOf(ada.store)).toBe(before);
    expect((await ada.store.list()).map((photo) => photo.name)).toEqual(["one.jpg"]);

    const next = await moveAlbum(ada, { folderId });
    expect((await ada.store.list()).map((photo) => photo.name)).toEqual(["one.jpg"]);
    await until(() => marks().length === 0);
    expect(marks()).toEqual([]);
    expect(await keyOf(ada.store)).toBe(next);
    await Promise.all([ada.store.close(), ben.close()]);
  }, 30_000);

  it("is cleared at the next start when the app was killed during it", async () => {
    const { ada, ben, folderId, targets, seesTargets, marks, filesOn, keyOf, until, heard } =
      await album();
    const { promise: reached, resolve: onReached } = Promise.withResolvers<void>();
    const before = await startMove(ada, {
      folderId,
      prepare(deps) {
        seesTargets(deps);
        const openOwn = deps.drives.openOwn;
        deps.drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
          const drive = await openOwn(...args);
          const put = drive.put.bind(drive);
          drive.put = (...file: Parameters<typeof put>) => {
            if (file[0] !== "/device.json" || !targets.includes(drive)) return put(...file);
            onReached();
            return new Promise<void>(() => {});
          };
          return drive;
        };
      },
    });
    await reached;
    const [target] = targets;
    expect(filesOn(target!.key)).toBeGreaterThan(0);
    expect(marks()).toHaveLength(1);

    // Killed, so never closed. The next start clears the drive and moves the album anew.
    const again = createPhotoStore(restarted(ada.deps));
    await again.ready();
    await until(() => heard("move.targetCleared") && heard("albumKey.moved"));
    expect(filesOn(target!.key)).toBe(0);
    await until(() => marks().length === 0);
    expect(marks()).toEqual([]);
    expect(await keyOf(again)).not.toBe(before);
    expect((await again.list()).map((photo) => photo.name)).toEqual(["one.jpg"]);
    await Promise.all([again.close(), ben.close()]);
  }, 30_000);
});
