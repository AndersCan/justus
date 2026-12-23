/**
 * Ada adds and deletes photos while her album moves to a new key and new drives: the moved
 * album has every photo she added and none she deleted.
 */
import { describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";
import { moveAlbum } from "./fakes/move-album.ts";

/** Ada's album with Ben in it. `onNewDrive` sees each drive a move opens before the move uses it. */
async function album(onNewDrive: (drive: Drive) => void) {
  const hub = createFakeHub();
  function phone(deviceName: string) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  }
  const adaDeps = phone("Ada");
  const ada = { deps: adaDeps, store: createPhotoStore(adaDeps) };
  const ben = createPhotoStore(phone("Ben"));
  await ada.store.ready();
  await ben.ready();
  const created = await ada.store.createFolder("Trip");
  const { id: folderId, shareKey } = created[1]!.folder;
  await joinAsMember(ada.store, folderId, ben, shareKey);
  function seesNewDrives({ drives }: typeof adaDeps): void {
    const openOwn = drives.openOwn.bind(drives);
    const openDrive = drives.open.bind(drives);
    const newKeys = new Set<string>();
    drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
      const drive = await openOwn(...args);
      if (args[0]?.includes("/m1-")) {
        newKeys.add(drive.key);
        onNewDrive(drive);
      }
      return drive;
    };
    drives.open = async (...args: Parameters<typeof openDrive>) => {
      const opened = await openDrive(...args);
      if (opened[1] && newKeys.has(args[0])) onNewDrive(opened[1]);
      return opened;
    };
  }
  const move = () => moveAlbum(ada, { folderId, prepare: seesNewDrives });
  let count = 0;
  async function add(name: string): Promise<string> {
    count++;
    const file = join(adaDeps.cacheDir, `${name}.jpg`);
    adaDeps.fs.writeFileSync(file, new Uint8Array([1, 2, count % 256, count >> 8]));
    const [err, photo] = await ada.store.add(file, `${name}.jpg`, folderId);
    if (err) throw new Error(err.message);
    return photo.id;
  }
  async function names(): Promise<string[]> {
    const photos = await ada.store.list();
    return photos.map((photo) => photo.name).sort((a, b) => a.localeCompare(b));
  }
  const close = () => Promise.all([ada.store.close(), ben.close()]);
  return { ada, folderId, move, add, names, close };
}

describe("photos changed while the album moves", () => {
  it("keeps one added after the copy and drops one deleted after it", async () => {
    let afterCopy: (() => Promise<void>) | undefined;
    const { ada, folderId, move, add, names, close } = await album((drive) => {
      const put = drive.put.bind(drive);
      drive.put = async (...args) => {
        const run = args[0] === "/device.json" ? afterCopy : undefined;
        if (run) afterCopy = undefined;
        await run?.();
        return put(...args);
      };
    });
    const first = await add("first");
    await add("second");
    // An add waits for the move to end, so it is started here and awaited after it.
    let late: Promise<string> | undefined;
    afterCopy = async () => {
      late = add("late");
      expect((await ada.store.remove(first, folderId))[0]).toBeNull();
    };
    await move();
    expect(afterCopy).toBeUndefined();
    await late;
    expect(await names()).toEqual(["late.jpg", "second.jpg"]);
    await close();
  }, 30_000);

  it("keeps a photo added during the last pass over the changes", async () => {
    const adding: Promise<string>[] = [];
    let moving = false;
    const { move, add, names, close } = await album((drive) => {
      const list = drive.list.bind(drive);
      drive.list = (...args) => {
        // Every pass lists the thumbnails last: a photo added then is one that pass does not see.
        if (moving && args[0] === "/thumbs") adding.push(add(`during-${adding.length}`));
        return list(...args);
      };
    });
    await add("start");
    moving = true;
    await move();
    moving = false;
    await Promise.all(adding);
    const wanted = ["start.jpg", ...adding.map((_, position) => `during-${position}.jpg`)];
    expect(adding.length).toBeGreaterThan(1);
    expect(await names()).toEqual(wanted.sort((a, b) => a.localeCompare(b)));
    await close();
  }, 30_000);
});
