/**
 * albumOfDrive maps a drive key to the album that holds the drive.
 * Two phones: Ada (Admin) and Ben (joined member), as in keep-all.
 */
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import { fakeStoreDeps, type FakeStoreDeps, joinThroughAsk } from "./fakes/fake-store-deps.ts";

type PhotoStore = ReturnType<typeof createPhotoStore>;

type Debug = {
  folders: Array<{ id: string; folderDrive: { key: string }; selfDrive: { key: string } }>;
};

interface Pair {
  adminStore: PhotoStore;
  joinerStore: PhotoStore;
  admin: FakeStoreDeps;
  joiner: FakeStoreDeps;
  folderId: string;
  joinerFolderId: string;
}

/** Ada's album, with Ben joined as a member; both phones have it active. */
async function albumWithBen(): Promise<Pair> {
  const hub = createFakeHub();
  const admin = fakeStoreDeps({ hub, deviceName: "Ada", videoSwitch: "on" });
  const joiner = fakeStoreDeps({ hub, deviceName: "Ben", videoSwitch: "on" });
  const adminStore = createPhotoStore(admin);
  const joinerStore = createPhotoStore(joiner);
  await adminStore.ready();
  await joinerStore.ready();

  const [createError, created] = await adminStore.createFolder("Trip");
  expect(createError).toBeNull();
  const { id: folderId, shareKey } = created!.folder;
  expect((await adminStore.setActive(folderId))[0]).toBeNull();
  await joinThroughAsk(adminStore, folderId, joinerStore, shareKey);
  const joinerFolderId = (await joinerStore.folders()).folders.find(
    (f) => f.shareKey === shareKey,
  )!.id;
  expect((await joinerStore.setActive(joinerFolderId))[0]).toBeNull();
  return { adminStore, joinerStore, admin, joiner, folderId, joinerFolderId };
}

/** The folder drive and self drive keys of the album `folderId` on one phone. */
function drivesOf(store: PhotoStore, folderId: string) {
  const debug = store.debugState() as unknown as Debug;
  const folder = debug.folders.find((f) => f.id === folderId)!;
  return { folderDrive: folder.folderDrive.key, selfDrive: folder.selfDrive.key };
}

const UNKNOWN_DRIVE = "f".repeat(64);

describe("albumOfDrive", () => {
  it("finds the album for the Admin's drive on the joiner's phone", async () => {
    const pair = await albumWithBen();
    const admin = drivesOf(pair.adminStore, pair.folderId);

    expect(pair.joinerStore.albumOfDrive(admin.folderDrive)).toBe(pair.joinerFolderId);

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });

  it("finds the album for a member's drive on the Admin's phone", async () => {
    const pair = await albumWithBen();
    const joiner = drivesOf(pair.joinerStore, pair.joinerFolderId);

    expect(pair.adminStore.albumOfDrive(joiner.selfDrive)).toBe(pair.folderId);

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });

  it("picks the right album when two albums share the same people", async () => {
    const pair = await albumWithBen();
    const [createError, created] = await pair.adminStore.createFolder("Second");
    expect(createError).toBeNull();
    const { id: secondId, shareKey } = created!.folder;
    await pair.adminStore.setActive(secondId);
    await joinThroughAsk(pair.adminStore, secondId, pair.joinerStore, shareKey);
    const joinerSecondId = (await pair.joinerStore.folders()).folders.find(
      (f) => f.shareKey === shareKey,
    )!.id;
    await pair.joinerStore.setActive(joinerSecondId);

    const firstDrive = drivesOf(pair.adminStore, pair.folderId).folderDrive;
    const secondDrive = drivesOf(pair.adminStore, secondId).folderDrive;
    expect(pair.joinerStore.albumOfDrive(firstDrive)).toBe(pair.joinerFolderId);
    expect(pair.joinerStore.albumOfDrive(secondDrive)).toBe(joinerSecondId);

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });

  it("an unknown drive gives undefined", async () => {
    const pair = await albumWithBen();

    expect(pair.joinerStore.albumOfDrive(UNKNOWN_DRIVE)).toBeUndefined();

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });
});
