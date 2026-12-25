/** A phone that an earlier version handed the album to, and that taps Leave before it has read so. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { writeHandover } from "./fakes/handed-over-album.ts";

type Hub = ReturnType<typeof createFakeHub>;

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

/** Ben's phone, started with the album an earlier version of Ada's phone was handing to him. `writeNote` is her last step: it says the album is his. */
async function handingToBen() {
  const hub = createFakeHub();
  const [ada, ben] = [phone(hub, { deviceName: "Ada" }), phone(hub, { deviceName: "Ben" })];
  await Promise.all([ada.store.ready(), ben.store.ready()]);
  const [, created] = await ada.store.createFolder("Trip");
  const { id = "", shareKey = "" } = created?.folder ?? {};
  await joinThroughAsk(ada.store, id, ben.store, shareKey);
  await Promise.all([ada.store.close(), ben.store.close()]);

  const [adaDeps, benDeps] = [restarted(ada.deps), restarted(ben.deps)];
  const writeNote = await writeHandover({ from: adaDeps, to: benDeps, folderId: id });
  await benDeps.drives.close();

  const store = createPhotoStore(restarted(benDeps));
  await store.ready();
  const { folders } = await store.folders();
  expect(folders.map(({ role }) => role)).toEqual(["member"]);
  async function close() {
    await Promise.all([store.close(), adaDeps.drives.close()]);
  }
  return { store, albumId: folders[0]?.id ?? "", writeNote, close };
}

it("Leave right after the album became this phone's keeps it: its Admin cannot leave", async () => {
  const { store, albumId, writeNote, close } = await handingToBen();
  await writeNote();

  const [refused] = await store.leaveAlbum(albumId);

  expect(refused?.code).toBe(PhotoError.ADMIN_CANNOT_LEAVE);
  const { folders } = await store.folders();
  expect(folders.map(({ role }) => role)).toEqual(["creator"]);
  await close();
});

it("Leave works while the album is still the earlier Admin's", async () => {
  const { store, albumId, close } = await handingToBen();

  const [refused] = await store.leaveAlbum(albumId);

  expect(refused).toBeNull();
  expect((await store.folders()).folders).toEqual([]);
  await close();
});
