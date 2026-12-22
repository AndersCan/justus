/** Ada's phone claims a photo of Ben's it does not have, and dropping that claim fails at first. */
import { afterEach, expect, it } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";

/** Longer than the first wait before a retry, shorter than the first two. */
const PAST_FIRST_RETRY_MS = 3_000;
function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

const stores: PhotoStore[] = [];
afterEach(async () => {
  for (const store of stores.splice(0)) await store.close();
});

/** Ada's album as a move leaves it: her marks are on the drive before the photo's bytes are. */
async function adaClaimingBensPhoto(failures: number) {
  const hub = createFakeHub();
  function phone(deviceName: string) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  }
  const adaDeps = phone("Ada");
  const benDeps = phone("Ben");
  const adaBefore = createPhotoStore(adaDeps);
  const ben = createPhotoStore(benDeps);
  stores.push(ben);
  await adaBefore.ready();
  await ben.ready();
  const [, created] = await adaBefore.createFolder("Trip");
  const { id: folderId, shareKey } = created!.folder;
  await joinAsMember(adaBefore, folderId, ben, shareKey);
  const file = join(benDeps.cacheDir, "one.jpg");
  benDeps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  const [, photo] = await ben.add(file, "one.jpg");
  await adaBefore.close();

  const heldPath = `/held/${photo!.id}`;
  const phoneState = { tries: 0, hasBytes: false };
  const wrapped = new WeakSet<Drive>();
  const again = restarted(adaDeps);
  function wrap(drive: Drive) {
    if (wrapped.has(drive)) return;
    wrapped.add(drive);
    const del = drive.del.bind(drive);
    const has = drive.has.bind(drive);
    // The fake holds every listed file; on a real phone Ben's photo is not fetched yet.
    drive.has = async (path) =>
      (phoneState.hasBytes || !path.startsWith("/photos/")) && (await has(path));
    drive.del = async (path) => {
      if (path === heldPath && ++phoneState.tries <= failures) throw new Error("disk full");
      return del(path);
    };
  }
  const open = again.drives.open.bind(again.drives);
  let isPlanted = false;
  again.drives.open = async (...args: Parameters<typeof open>) => {
    const opened = await open(...args);
    const drive = opened[1];
    if (drive) wrap(drive);
    if (drive && args[0] === shareKey && !isPlanted) {
      isPlanted = true;
      await drive.put("/holding.json", Buffer.from(JSON.stringify({ version: 1 })));
      await drive.put(heldPath, Buffer.from("1"));
    }
    return opened;
  };
  const ada = createPhotoStore(again);
  stores.push(ada);
  await ada.ready();
  expect(await ada.list({ all: true })).toHaveLength(1);
  function isClaimed() {
    return again.node.replicas.get(shareKey)?.files.has(heldPath);
  }
  return { ada, folderId, phoneState, isClaimed };
}

it.each([0, 1, 2])(
  "drops the claim after %i failed tries, though nothing lists the album again",
  async (failures) => {
    const { phoneState, isClaimed } = await adaClaimingBensPhoto(failures);
    await expect.poll(isClaimed, { timeout: 12_000 }).toBe(false);
    expect(phoneState.tries).toBe(failures + 1);
  },
  30_000,
);

it("does not try again on every listing", async () => {
  const { ada, phoneState } = await adaClaimingBensPhoto(Infinity);
  await expect.poll(() => phoneState.tries).toBe(1);
  for (let i = 0; i < 10; i++) await ada.list({ all: true });
  expect(phoneState.tries).toBe(1);
}, 30_000);

it("keeps the claim when the photo arrives before the next try", async () => {
  const { phoneState, isClaimed } = await adaClaimingBensPhoto(1);
  await expect.poll(() => phoneState.tries).toBe(1);
  phoneState.hasBytes = true;
  await sleep(PAST_FIRST_RETRY_MS);
  expect(phoneState.tries).toBe(1);
  expect(isClaimed()).toBe(true);
}, 30_000);

it("stops trying once the album is gone from the phone", async () => {
  const { ada, folderId, phoneState } = await adaClaimingBensPhoto(Infinity);
  await expect.poll(() => phoneState.tries).toBe(1);
  const [err] = await ada.deleteAlbum(folderId);
  expect(err).toBeNull();
  // Deleting the album empties its drive, the mark included.
  const afterDelete = phoneState.tries;
  await sleep(PAST_FIRST_RETRY_MS);
  expect(phoneState.tries).toBe(afterDelete);
}, 30_000);
