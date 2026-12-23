/** Someone leaves and their phone goes off before the file that names it arrived: the Admin's album still takes them off its lists, and later changes to its people go on. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";

/** The album drives of other people reach this phone, but not their `/device.json`: a read of it ends only at its time limit. */
function withholdDeviceFiles(drives: DriveStore): void {
  const openDrive = drives.open.bind(drives);
  drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await openDrive(...args);
    const drive = opened[1];
    const isAlbumDrive = args[1].albumKey !== undefined;
    if (drive && isAlbumDrive) {
      const readSmall = drive.readSmall.bind(drive);
      drive.readSmall = (...asked: Parameters<Drive["readSmall"]>) => {
        const [file, , options] = asked;
        if (file !== "/device.json") return readSmall(...asked);
        return new Promise((resolve) => {
          if (options) setTimeout(() => resolve(undefined), options.timeoutMs);
        });
      };
    }
    return opened;
  };
}

it("a Remove after someone left finishes though the leaver's phone never sent the file that names it", async () => {
  const hub = createFakeHub();
  function phone(deviceName: string) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  }
  const adaPhone = phone("Ada");
  withholdDeviceFiles(adaPhone.drives);
  const ada = createPhotoStore(adaPhone);
  const ben = createPhotoStore(phone("Ben"));
  const cyrus = createPhotoStore(phone("Cy"));
  const stores = [ada, ben, cyrus];
  await Promise.all(stores.map((store) => store.ready()));
  const [createError, created] = await ada.createFolder("Trip");
  if (createError) throw new Error(createError.message);
  const { id, shareKey } = created.folder;
  await joinAsMember(ada, id, ben, shareKey);
  const cyrusKey = await joinAsMember(ada, id, cyrus, shareKey);

  const { folders: bensAlbums } = await ben.folders();
  await ben.leaveAlbum(bensAlbums[0]?.id ?? "");
  async function whoLeft() {
    return (await ada.folders()).folders[0]?.whoLeft?.length;
  }
  await expect.poll(whoLeft, { timeout: 15_000 }).toBe(1);
  const [, removed] = await ada.removeMember(id, cyrusKey);

  expect(removed).toEqual({ ok: true });
  await Promise.all(stores.map((store) => store.close()));
}, 40_000);
