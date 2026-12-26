/**
 * downloadSource maps a drive key and a connection (swarm noise) key to the
 * album that holds the drive and the member whose phone has that connection.
 * Two phones: Ada (Admin) and Ben (joined member), as in keep-all.
 */
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import { fakeStoreDeps, type FakeStoreDeps, joinThroughAsk } from "./fakes/fake-store-deps.ts";

type Debug = {
  swarmKey: string | null;
  folders: Array<{ id: string; folderDrive: { key: string }; selfDrive: { key: string } }>;
};

type Member = { key: string; name: string; connected?: boolean };

type PhotoStore = ReturnType<typeof createPhotoStore>;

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

/** The drive keys and connection key of the album `folderId` on one phone. */
function keysOf(store: PhotoStore, folderId: string) {
  const debug = store.debugState() as unknown as Debug;
  const folder = debug.folders.find((f) => f.id === folderId)!;
  return {
    folderDrive: folder.folderDrive.key,
    selfDrive: folder.selfDrive.key,
    swarmKey: debug.swarmKey!,
  };
}

interface UntilConnectedOptions {
  name: string;
}

/** Polls until the other phone shows as connected in this phone's album status. */
async function untilConnected(store: PhotoStore, options: UntilConnectedOptions): Promise<void> {
  const { name } = options;
  for (let waited = 0; waited < 4_000; waited += 20) {
    const { members }: { members: Member[] } = await store.status();
    if (members.some((m) => m.name === name && m.connected)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${options.name} never shows as connected`);
}
const UNKNOWN_DRIVE = "f".repeat(64);
const UNKNOWN_CONNECTION = "e".repeat(64);

describe("downloadSource", () => {
  it("the joiner finds the Admin's album and the Admin's member key", async () => {
    const pair = await albumWithBen();
    const admin = keysOf(pair.adminStore, pair.folderId);
    await untilConnected(pair.joinerStore, { name: "Ada" });
    const joinerStatus = await pair.joinerStore.status();

    const found = pair.joinerStore.downloadSource({
      driveKey: admin.folderDrive,
      peerKey: admin.swarmKey,
    });
    expect(found).toBeDefined();
    expect(found!.folderId).toBe(pair.joinerFolderId);
    expect(found!.memberKey).toBeDefined();
    expect(joinerStatus.members.map((m: Member) => m.key)).toContain(found!.memberKey);

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });

  it("the Admin finds the joiner's album and the joiner's member key", async () => {
    const pair = await albumWithBen();
    const joiner = keysOf(pair.joinerStore, pair.joinerFolderId);
    await untilConnected(pair.adminStore, { name: "Ben" });
    const adminStatus = await pair.adminStore.status();

    const found = pair.adminStore.downloadSource({
      driveKey: joiner.selfDrive,
      peerKey: joiner.swarmKey,
    });
    expect(found).toBeDefined();
    expect(found!.folderId).toBe(pair.folderId);
    expect(found!.memberKey).toBe(joiner.selfDrive);
    expect(adminStatus.members.map((m: Member) => m.key)).toContain(found!.memberKey);

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });

  it("names the sender's member of the right album when two people share two albums", async () => {
    const pair = await albumWithBen();
    const [createError, created] = await pair.adminStore.createFolder("Second");
    expect(createError).toBeNull();
    const { id: secondId, shareKey } = created!.folder;
    await pair.adminStore.setActive(secondId);
    await joinThroughAsk(pair.adminStore, secondId, pair.joinerStore, shareKey);
    const joinerSecondId = (await pair.joinerStore.folders()).folders.find(
      (folder) => folder.shareKey === shareKey,
    )!.id;
    for (const folderId of [pair.joinerFolderId, joinerSecondId]) {
      await pair.joinerStore.setActive(folderId);
      await untilConnected(pair.joinerStore, { name: "Ada" });
      const { members }: { members: Member[] } = await pair.joinerStore.status();
      const { folderDrive } = keysOf(pair.joinerStore, folderId);
      const found = pair.joinerStore.downloadSource({
        driveKey: folderDrive,
        peerKey: keysOf(pair.adminStore, pair.folderId).swarmKey,
      });
      expect(found?.folderId).toBe(folderId);
      expect(members.find((member) => member.key === found?.memberKey)?.name).toBe("Ada");
    }

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });

  it("an unknown connection key gives the album without a member", async () => {
    const pair = await albumWithBen();
    const admin = keysOf(pair.adminStore, pair.folderId);

    const found = pair.joinerStore.downloadSource({
      driveKey: admin.folderDrive,
      peerKey: UNKNOWN_CONNECTION,
    });
    expect(found).toEqual({ folderId: pair.joinerFolderId });

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });

  it("an unknown drive gives undefined", async () => {
    const pair = await albumWithBen();
    const admin = keysOf(pair.adminStore, pair.folderId);

    expect(
      pair.joinerStore.downloadSource({ driveKey: UNKNOWN_DRIVE, peerKey: admin.swarmKey }),
    ).toBeUndefined();

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });

  it("isOnMobileData follows setNetwork", async () => {
    const pair = await albumWithBen();
    expect(pair.joinerStore.isOnMobileData()).toBe(false);

    expect((await pair.joinerStore.setNetwork({ mobileData: true }))[0]).toBeNull();
    expect(pair.joinerStore.isOnMobileData()).toBe(true);

    expect((await pair.joinerStore.setNetwork({ mobileData: false }))[0]).toBeNull();
    expect(pair.joinerStore.isOnMobileData()).toBe(false);

    await pair.adminStore.close();
    await pair.joinerStore.close();
  });
});
