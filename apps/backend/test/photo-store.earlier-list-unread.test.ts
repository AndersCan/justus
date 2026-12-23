/** The list of earlier drives is on the Admin's drive and may not be here when this phone looks for it. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  type FakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { handOver, type HandoverPhone } from "./fakes/handed-over-album.ts";

const LIST = "/earlier.json";

/** On this phone no read of the earlier list gets an answer. */
function withoutEarlierList(deps: FakeStoreDeps): FakeStoreDeps {
  const openDrive = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await openDrive(...args);
    const drive = opened[1];
    if (drive) {
      const readBytes = drive.readBytes.bind(drive);
      const readSmall = drive.readSmall.bind(drive);
      drive.readBytes = async (...asked: Parameters<Drive["readBytes"]>) =>
        asked[0] === LIST ? undefined : readBytes(...asked);
      drive.readSmall = async (...asked: Parameters<Drive["readSmall"]>) =>
        asked[0] === LIST ? undefined : readSmall(...asked);
    }
    return opened;
  };
  return deps;
}

it("a member keeps the earlier Admin's photos while the list of earlier drives is not here", async () => {
  const hub = createFakeHub();
  function phone(deviceName: string): HandoverPhone {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
    return { deps, store: createPhotoStore(deps) };
  }
  const ada = phone("Ada");
  const ben = phone("Ben");
  const dora = phone("Dora");
  await Promise.all([ada, ben, dora].map(({ store }) => store.ready()));
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey } = created.folder;
  await joinAsMember(ada.store, id, ben.store, shareKey);
  await joinAsMember(ada.store, id, dora.store, shareKey);
  const photosOfDora = async () => (await dora.store.list({ all: true })).length;
  expect((await ada.store.addBytes("beach.jpg", new Uint8Array([1, 2, 3])))[0]).toBeNull();
  await expect.poll(photosOfDora, { timeout: 5_000 }).toBe(1);
  await handOver({ from: ada, to: ben, folderId: id });
  const savedEarlier = () => {
    const file = `${dora.deps.storageDir}/justus.json`;
    return JSON.parse(String(dora.deps.fs.readFileSync(file, "utf8"))).folders[0].earlier;
  };
  await expect.poll(() => savedEarlier()?.length, { timeout: 8_000 }).toBe(1);

  await dora.store.close();
  dora.deps = withoutEarlierList(restarted(dora.deps));
  dora.store = createPhotoStore(dora.deps);
  await dora.store.ready();
  await new Promise((resolve) => setTimeout(resolve, 1_000));

  expect(savedEarlier()?.length).toBe(1);
  expect(await photosOfDora()).toBe(1);
  await Promise.all([ada, ben, dora].map(({ store }) => store.close()));
}, 40_000);
