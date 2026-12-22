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
  const openOwn = deps.drives.openOwn.bind(deps.drives);
  deps.drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
    const drive = await openOwn(...args);
    if (args[0]?.includes("/m1-")) targets.push(drive);
    return drive;
  };
  const ada = createPhotoStore(deps);
  const ben = createPhotoStore(phone("Ben"));
  await ada.ready();
  await ben.ready();
  const created = await ada.createFolder("Trip");
  const { id: folderId, shareKey } = created[1]!.folder;
  const benKey = await joinAsMember(ada, folderId, ben, shareKey);
  const file = join(deps.cacheDir, "one.jpg");
  deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  expect((await ada.add(file, "one.jpg", folderId))[0]).toBeNull();
  const marks = () =>
    deps.fs
      .readdirSync(deps.storageDir)
      .filter((name: unknown) => String(name).startsWith("unfinished"));
  const filesOn = (key: string) => deps.node.replicas.get(key)?.files.size ?? 0;
  return { deps, ada, ben, folderId, benKey, targets, events, marks, filesOn };
}

describe("a move that does not finish", () => {
  it("leaves nothing behind when it fails after the copy", async () => {
    const { deps, ada, ben, folderId, benKey, targets, marks, filesOn } = await album();
    const open = deps.drives.open.bind(deps.drives);
    deps.drives.open = async (...args: Parameters<typeof open>) => {
      const fails = targets.length === 1 && args[0] === targets[0]?.key;
      if (!fails) return open(...args);
      deps.drives.open = open;
      return [new Error("not ready"), null];
    };
    expect((await ada.removeMember(folderId, benKey))[0]).not.toBeNull();
    expect(filesOn(targets[0]!.key)).toBe(0);
    expect(marks()).toEqual([]);
    expect((await ada.removeMember(folderId, benKey))[0]).toBeNull();
    expect((await ada.list()).map((photo) => photo.name)).toEqual(["one.jpg"]);
    expect(marks()).toEqual([]);
    await Promise.all([ada.close(), ben.close()]);
  }, 30_000);

  it("is cleared at the next start when the app was killed during it", async () => {
    const { deps, ada, ben, folderId, benKey, targets, events, marks, filesOn } = await album();
    const openOwn = deps.drives.openOwn;
    const reached = new Promise<void>((resolve) => {
      deps.drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
        const drive = await openOwn(...args);
        const put = drive.put.bind(drive);
        drive.put = (...file: Parameters<typeof put>) => {
          if (file[0] !== "/device.json" || !targets.includes(drive)) return put(...file);
          resolve();
          return new Promise<void>(() => {});
        };
        return drive;
      };
    });
    void ada.removeMember(folderId, benKey);
    await reached;
    const [target] = targets;
    expect(filesOn(target!.key)).toBeGreaterThan(0);
    expect(marks()).toHaveLength(1);

    const again = createPhotoStore(restarted(deps));
    await again.ready();
    const cleared = () => events.some((event) => event.event === "move.targetCleared");
    for (let tries = 0; tries < 100 && !cleared(); tries++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }
    expect(filesOn(target!.key)).toBe(0);
    expect(marks()).toEqual([]);
    expect((await again.list()).map((photo) => photo.name)).toEqual(["one.jpg"]);
    await Promise.all([again.close(), ben.close()]);
  }, 30_000);
});
