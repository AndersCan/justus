/** A Remove finishes though the file that names the removed person's phone never arrived, and they hear of it. */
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

it("Remove finishes though the removed person's phone never sent the file that names it", async () => {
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
  await Promise.all([ada.ready(), ben.ready()]);
  const [createError, created] = await ada.createFolder("Trip");
  if (createError) throw new Error(createError.message);
  const { id, shareKey } = created.folder;
  const benKey = await joinAsMember(ada, id, ben, shareKey);

  const [, removed] = await ada.removeMember(id, benKey);

  expect(removed).toEqual({ ok: true });
  const { folders: adasAlbums } = await ada.folders();
  expect(adasAlbums.find((album) => album.id === id)?.shareKey).toBe(shareKey);
  const { members } = await ada.status();
  expect(members.map((member: { name: string }) => member.name)).toEqual(["Ada"]);
  async function bensNotice() {
    const { folders: bensAlbums } = await ben.folders();
    return bensAlbums.find((album) => album.shareKey === shareKey)?.notice?.kind;
  }
  await expect.poll(bensNotice, { timeout: 5_000 }).toBe("removed");
  await Promise.all([ada.close(), ben.close()]);
}, 20_000);
