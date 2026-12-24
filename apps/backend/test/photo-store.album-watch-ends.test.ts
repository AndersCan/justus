/** The watch on the Admin's drive that hears a Remove: it goes on in an archived album, and ends with the album. */
import { afterEach, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";
import {
  addFakeNode,
  createFakeHub,
  type FakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";

interface PhoneOptions {
  deviceName: string;
}

const closing: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closing.splice(0).map((close) => close()));
});

async function newPhone(hub: FakeHub, options: PhoneOptions) {
  const { deviceName } = options;
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  const store = createPhotoStore(deps);
  closing.push(() => store.close());
  await store.ready();
  return { node, store };
}

type Phone = Awaited<ReturnType<typeof newPhone>>;

async function newAlbum(phone: Phone, options: { name: string }) {
  const [failed, created] = await phone.store.createFolder(options.name);
  if (failed) throw failed;
  return created.folder;
}

/** How many listen for changes of the Admin's drive on this phone. */
function watchersOf(phone: Phone, options: { shareKey: string }): number | undefined {
  return phone.node.replicas.get(options.shareKey)?.listeners.size;
}

it("goes on in an archived album, so that a Remove is heard there", async () => {
  const hub = createFakeHub();
  const ada = await newPhone(hub, { deviceName: "Ada" });
  const ben = await newPhone(hub, { deviceName: "Ben" });
  const { id, shareKey } = await newAlbum(ada, { name: "Trip" });
  await joinAsMember(ada.store, id, ben.store, shareKey);
  const other = await newAlbum(ben, { name: "Other" });
  const { folders } = await ben.store.folders();
  const { id: bensId = "" } = folders.find((one) => one.shareKey === shareKey) ?? {};
  const before = watchersOf(ben, { shareKey });

  const [notArchived] = await ben.store.archiveAlbum(bensId);
  await ben.store.setActive(other.id);

  expect(before).toBeGreaterThan(0);
  expect({ notArchived, watchers: watchersOf(ben, { shareKey }) }).toEqual({
    notArchived: null,
    watchers: before,
  });
});

it("ends when the Admin deletes the album", async () => {
  const hub = createFakeHub();
  const ada = await newPhone(hub, { deviceName: "Ada" });
  const { id, shareKey } = await newAlbum(ada, { name: "Trip" });
  expect(watchersOf(ada, { shareKey })).toBeGreaterThan(0);

  const [notDeleted] = await ada.store.deleteAlbum(id);

  const watchers = watchersOf(ada, { shareKey });
  expect({ notDeleted, watchers }).toEqual({ notDeleted: null, watchers: 0 });
});
