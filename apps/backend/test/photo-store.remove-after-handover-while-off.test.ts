/** A Remove finishes in an album that was handed over, though the first Admin's phone is off and part of her photo list never arrived; nobody's photos leave the album. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveEntry, DriveStore } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";

/** What a listing does when a block of it is on no phone that can be reached. */
function neverArrives(): AsyncIterable<DriveEntry> {
  return { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) };
}

/** Makes the lists of the drives in `unreachable` wait without an end, or throw when asked not to wait. */
function loseLists(drives: DriveStore, unreachable: ReadonlySet<string>): void {
  const openDrive = drives.open.bind(drives);
  drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await openDrive(...args);
    const drive = opened[1];
    if (drive) {
      const list = drive.list.bind(drive);
      drive.list = (...asked: Parameters<Drive["list"]>) => {
        if (!unreachable.has(drive.key)) return list(...asked);
        if (asked[1]?.wait === false) throw new Error("BLOCK_NOT_AVAILABLE");
        return neverArrives();
      };
    }
    return opened;
  };
}

async function namesOn(store: PhotoStore): Promise<string[]> {
  const photos = await store.list({ all: true });
  const names = photos.map((photo) => photo.name);
  return names.toSorted();
}

it("Remove by the second Admin finishes and keeps every photo while the first Admin's phone is off", async () => {
  const hub = createFakeHub();
  function phone(deviceName: string) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  }
  const adaPhone = phone("Ada");
  const benPhone = phone("Ben");
  const unreachable = new Set<string>();
  loseLists(benPhone.drives, unreachable);
  const ada = createPhotoStore(adaPhone);
  const ben = createPhotoStore(benPhone);
  const cyrus = createPhotoStore(phone("Cy"));
  const dan = createPhotoStore(phone("Dan"));
  const stores = [ada, ben, cyrus, dan];
  await Promise.all(stores.map((store) => store.ready()));
  const [createError, created] = await ada.createFolder("Trip");
  if (createError) throw new Error(createError.message);
  const { id, shareKey } = created.folder;
  const benKey = await joinAsMember(ada, id, ben, shareKey);
  const cyrusKey = await joinAsMember(ada, id, cyrus, shareKey);
  await joinAsMember(ada, id, dan, shareKey);
  await ada.addBytes("a.jpg", new Uint8Array([1, 7, 7]), id);
  const { folders: bensAlbums } = await ben.folders();
  const bensId = bensAlbums[0]?.id ?? "";
  await ben.addBytes("b.jpg", new Uint8Array([2, 7, 7]), bensId);
  const everyPhoto = ["a.jpg", "b.jpg"];
  await Promise.all(
    stores.map((store) =>
      expect.poll(() => namesOn(store), { timeout: 5_000 }).toEqual(everyPhoto),
    ),
  );
  const [handError] = await ada.handOver(id, benKey);
  expect(handError).toBeNull();
  async function bensRole() {
    return (await ben.folders()).folders[0]?.role;
  }
  await expect.poll(bensRole, { timeout: 5_000 }).toBe("creator");
  await expect.poll(() => namesOn(ben), { timeout: 5_000 }).toEqual(everyPhoto);
  setFakeNodeConnected({ hub, node: adaPhone.node, connected: false });
  unreachable.add(shareKey);

  const [, removed] = await ben.removeMember(bensId, cyrusKey);

  expect(removed).toEqual({ ok: true });
  expect(await namesOn(ben)).toEqual(everyPhoto);
  // Ada's phone comes back and the missing part of her list arrives.
  unreachable.clear();
  setFakeNodeConnected({ hub, node: adaPhone.node, connected: true });
  await expect.poll(() => namesOn(ben), { timeout: 5_000 }).toEqual(everyPhoto);
  await expect.poll(() => namesOn(dan), { timeout: 5_000 }).toEqual(everyPhoto);
  await Promise.all(stores.map((store) => store.close()));
}, 40_000);
