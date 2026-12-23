/** Somebody who leaves before any phone asked for their drive since the app started: the Admin reads there that they left. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import {
  addFakeNode,
  createFakeHub,
  type FakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";

interface PhoneOptions {
  deviceName: string;
}

function newPhone(hub: FakeHub, options: PhoneOptions) {
  const { deviceName } = options;
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  return { hub, node, deps, store: createPhotoStore(deps) };
}

it("gives the Admin the drive that says this phone left, also when nobody asked for it before", async () => {
  const hub = createFakeHub();
  const ada = newPhone(hub, { deviceName: "Ada" });
  const ben = newPhone(hub, { deviceName: "Ben" });
  await Promise.all([ada.store.ready(), ben.store.ready()]);
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw failed;
  const { id, shareKey } = created.folder;
  await joinAsMember(ada.store, id, ben.store, shareKey);
  const { folders } = await ben.store.folders();
  const { id: bensId = "", driveKey = "" } = folders.find((one) => one.shareKey === shareKey) ?? {};
  // Started again with nobody around: no phone has asked Ben's for a drive since.
  await ben.store.close();
  setFakeNodeConnected({ hub, node: ada.node, connected: false });
  const later = createPhotoStore(restarted(ben.deps));
  await later.ready();

  const [notLeft] = await later.leaveAlbum(bensId);

  const discoveryKey = ben.deps.drives.discoveryKeyOf(driveKey);
  const people = { ada: ada.node.ownKeys.get(""), stranger: "ee".repeat(32) };
  const given = Object.entries(people).filter(([, identity]) => {
    return ben.node.mayServe?.({ identity, discoveryKey });
  });
  expect({ notLeft, given: given.map(([name]) => name) }).toEqual({
    notLeft: null,
    given: ["ada"],
  });
  await Promise.all([ada.store.close(), later.close()]);
});
