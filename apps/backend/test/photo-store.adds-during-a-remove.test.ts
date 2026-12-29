/** A photo added during a Remove never reaches the person removed. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "./fakes/fake-store-deps.ts";

type Hub = ReturnType<typeof createFakeHub>;
function phone(hub: Hub, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ hub, node, deviceName, server });
  return { deps, store: createPhotoStore(deps) };
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  await expect.poll(done, { timeout: 15_000, interval: 20 }).toBe(true);
}

function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 300));
}

function identityOf(holder: ReturnType<typeof phone>): string {
  return (holder.store.debugState() as { identityDrive: string }).identityDrive;
}

/** Ada made the album; Ben and Cleo joined through the invite. */
async function threeInAlbum() {
  const hub = createFakeHub();
  const adaPhone = phone(hub, "Ada");
  const ben = phone(hub, "Ben");
  const cleo = phone(hub, "Cleo");
  for (const member of [adaPhone, ben, cleo]) await member.store.ready();
  const created = await adaPhone.store.createFolder("Trip");
  const [, createdBody] = created;
  if (!createdBody) throw new Error("album not created");
  const folderId = createdBody.folder.id;
  const inviteCode = createdBody.folder.invite?.code;
  if (inviteCode === undefined) throw new Error("no invite");
  let benKey = "";
  for (const joiner of [ben, cleo]) {
    await joiner.store.ask({ code: inviteCode, owner: identityOf(adaPhone) });
    let requesterKey = "";
    await until(async () => {
      requesterKey = (await adaPhone.store.requests()).requests[0]?.requesterKey ?? "";
      return requesterKey !== "";
    });
    expect((await adaPhone.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
    if (joiner === ben) benKey = requesterKey;
    await until(async () => (await joiner.store.folders()).folders.length === 1);
  }
  const cleoId = (await cleo.store.folders()).folders[0]?.id ?? "";
  await adaPhone.store.setActive(folderId);
  await cleo.store.setActive(cleoId);
  await ben.store.setActive((await ben.store.folders()).folders[0]?.id ?? "");
  return { hub, ada: adaPhone, ben, cleo, folderId, benKey };
}

async function namesOn(holder: Pick<ReturnType<typeof phone>, "store">): Promise<string[]> {
  return (await holder.store.list()).map((photo) => photo.name);
}

it("a photo added while a removal is unfinished is refused and never reaches the person removed", async () => {
  const album = await threeInAlbum();
  const { shareKey } = (await album.ada.store.folders()).folders[0] ?? {};
  if (shareKey === undefined) throw new Error("no album");
  const [failed, drive] = await album.ada.deps.drives.open(shareKey, {
    albumKey: albumKeyFor(album.ada.deps, { driveKey: shareKey }),
  });
  if (failed) throw failed;
  const put = drive.put.bind(drive);
  drive.put = (...args: Parameters<typeof put>) =>
    args[0] === "/removed-people.json" ? Promise.reject(new Error("disk full")) : put(...args);
  expect((await album.ada.store.removeMember(album.folderId, album.benKey))[0]).not.toBeNull();

  const [refused] = await album.ada.store.addBytes("later.jpg", new Uint8Array([4, 5, 6]));
  expect(refused?.code).toBe(PhotoError.ALBUM_NOT_CHANGED);
  await settled();
  expect(await namesOn(album.ben)).toEqual([]);
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);

it("a photo added right after the tap on Remove never reaches the person removed", async () => {
  const album = await threeInAlbum();
  const removing = album.ada.store.removeMember(album.folderId, album.benKey);
  const adding = album.ada.store.addBytes("later.jpg", new Uint8Array([4, 5, 6]));
  expect((await removing)[0]).toBeNull();
  expect((await adding)[0]).toBeNull();
  await until(async () => (await namesOn(album.cleo)).includes("later.jpg"));
  await settled();
  expect(await namesOn(album.ben)).toEqual([]);
  await Promise.all([album.ada.store.close(), album.ben.store.close(), album.cleo.store.close()]);
}, 60_000);
