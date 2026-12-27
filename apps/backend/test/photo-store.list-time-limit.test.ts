/** An album fetched only partway has lists that nobody serves: reading them must not hold the photo list. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  type FakeStoreDeps,
  joinAsMember,
} from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";

/** What the photo list reads of the Admin's drive besides the photos. */
const LISTS = ["/removed.json", "/members.json", "/device.json"];

interface PartwayOptions {
  /** While true, the lists do not come: a read ends only when it has a limit. */
  isPartway: () => boolean;
}

function withLostLists(deps: FakeStoreDeps, options: PartwayOptions): FakeStoreDeps {
  const openDrive = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await openDrive(...args);
    const drive = opened[1];
    if (drive) {
      const readSmall = drive.readSmall.bind(drive);
      drive.readSmall = (...asked: Parameters<Drive["readSmall"]>) => {
        const [path, , limit] = asked;
        if (!options.isPartway() || !LISTS.includes(path)) return readSmall(...asked);
        return new Promise((_resolve, reject) => {
          if (limit) setTimeout(() => reject(new Error("timed out")), limit.timeoutMs);
        });
      };
    }
    return opened;
  };
  return deps;
}

it("lists the own photo when the Admin's lists stopped coming partway", async () => {
  const hub = createFakeHub();
  let isPartway = false;
  function depsOf(deviceName: string): FakeStoreDeps {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  }
  const ada = createPhotoStore(depsOf("Ada"));
  const ben = createPhotoStore(withLostLists(depsOf("Ben"), { isPartway: () => isPartway }));
  await Promise.all([ada.ready(), ben.ready()]);
  const [failed, created] = await ada.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  await joinAsMember(ada, created.folder.id, ben, created.folder.shareKey);
  expect((await ben.addBytes("beach.jpg", new Uint8Array([1, 2, 3])))[0]).toBeNull();

  isPartway = true;
  const late = new Promise<"late">((resolve) => setTimeout(() => resolve("late"), 7_000));
  const listed = await Promise.race([ben.list({ all: true }), late]);

  expect(listed === "late" ? listed : listed.map(({ name }) => name)).toEqual(["beach.jpg"]);
  isPartway = false;
  await Promise.all([ada.close(), ben.close()]);
}, 30_000);
