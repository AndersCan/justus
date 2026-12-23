/** A Remove finishes while the phone of someone who stays is off and part of their photo list never arrived. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveEntry, DriveStore } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";

/** What a listing does when a block of it is on no phone that can be reached. */
function neverArrives(): AsyncIterable<DriveEntry> {
  return { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) };
}

it("Remove finishes though the photo list of a member whose phone is off never arrives", async () => {
  const hub = createFakeHub();
  function phone(deviceName: string) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  }
  const adaPhone = phone("Ada");
  const unreachable = new Set<string>();
  const openDrive = adaPhone.drives.open.bind(adaPhone.drives);
  adaPhone.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await openDrive(...args);
    const drive = opened[1];
    if (drive) {
      const list = drive.list.bind(drive);
      drive.list = (...asked: Parameters<Drive["list"]>) =>
        unreachable.has(drive.key) ? neverArrives() : list(...asked);
    }
    return opened;
  };
  const ada = createPhotoStore(adaPhone);
  const ben = createPhotoStore(phone("Ben"));
  const cyrus = createPhotoStore(phone("Cy"));
  const stores = [ada, ben, cyrus];
  await Promise.all(stores.map((store) => store.ready()));
  const [createError, created] = await ada.createFolder("Trip");
  if (createError) throw new Error(createError.message);
  const { id, shareKey } = created.folder;
  const benKey = await joinAsMember(ada, id, ben, shareKey);
  unreachable.add(await joinAsMember(ada, id, cyrus, shareKey));

  const [, removed] = await ada.removeMember(id, benKey);
  expect(removed).toEqual({ ok: true });
  await Promise.all(stores.map((store) => store.close()));
}, 20_000);
