/**
 * When a member leaves by themselves, the album stays where it is for everybody
 * else, the leaver gets no photos added afterwards, and can ask to come back.
 */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "./fakes/fake-store-deps.ts";

interface PhoneOptions {
  deviceName: string;
}

interface SavedAlbumOptions {
  folderId: string;
}

interface SavedAlbum {
  id: string;
  albumKeys?: { id: string }[];
  moveOwed?: string[];
  whoLeft?: string[];
}

type Hub = ReturnType<typeof createFakeHub>;
type Phone = ReturnType<typeof phone>;

function phone(hub: Hub, options: PhoneOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({
    hub,
    node,
    deviceName: options.deviceName,
    server: new FakeLoopbackServer(),
  });
  return { deps, store: createPhotoStore(deps) };
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  await expect.poll(done, { timeout: 15_000, interval: 20 }).toBe(true);
}

function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 300));
}

/** The album as the phone saved it. */
function savedAlbum(saver: Phone, options: SavedAlbumOptions): SavedAlbum {
  const saved: { folders: SavedAlbum[] } = JSON.parse(
    saver.deps.fs.readFileSync(join(saver.deps.storageDir, "justus.json"), "utf8"),
  );
  const album = saved.folders.find((folder) => folder.id === options.folderId);
  if (!album) throw new Error("album not saved");
  return album;
}

function identityOf(holder: Phone): string {
  return (holder.store.debugState() as { identityDrive: string }).identityDrive;
}

/** Anna made the album; Nils and Cleo joined through the invite. */
async function threeInAlbum() {
  const hub = createFakeHub();
  const anna = phone(hub, { deviceName: "Anna" });
  const nils = phone(hub, { deviceName: "Nils" });
  const cleo = phone(hub, { deviceName: "Cleo" });
  for (const member of [anna, nils, cleo]) await member.store.ready();
  const created = await anna.store.createFolder("Trip");
  const [, createdBody] = created;
  if (!createdBody) throw new Error("album not created");
  const folderId = createdBody.folder.id;
  const inviteCode = createdBody.folder.invite?.code;
  if (inviteCode === undefined) throw new Error("no invite");
  for (const joiner of [nils, cleo]) {
    await joiner.store.ask({ code: inviteCode, owner: identityOf(anna) });
    let requesterKey = "";
    await until(async () => {
      requesterKey = (await anna.store.requests()).requests[0]?.requesterKey ?? "";
      return requesterKey !== "";
    });
    expect((await anna.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
    await until(async () => (await joiner.store.folders()).folders.length === 1);
  }
  const cleoFolders = await cleo.store.folders();
  const cleoId = cleoFolders.folders[0]?.id ?? "";
  await anna.store.setActive(folderId);
  await cleo.store.setActive(cleoId);
  await nils.store.setActive((await nils.store.folders()).folders[0]?.id ?? "");
  return { anna, nils, cleo, folderId, cleoId, inviteCode };
}

it("photos added after a member leaves stay from them, and they can come back through the same link", async () => {
  const s = await threeInAlbum();
  await s.anna.store.addBytes("before.jpg", new Uint8Array([1, 2, 3]));
  await until(async () => (await s.cleo.store.list()).length === 1);
  const oldKeyId = savedAlbum(s.anna, { folderId: s.folderId }).albumKeys?.[0]?.id;
  expect(oldKeyId).toBeDefined();

  expect((await s.cleo.store.leaveAlbum(s.cleoId))[0]).toBeNull();
  await until(
    () => savedAlbum(s.anna, { folderId: s.folderId }).whoLeft?.includes("Cleo") === true,
  );
  await until(() => savedAlbum(s.anna, { folderId: s.folderId }).moveOwed === undefined);

  await s.anna.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
  await until(async () => (await s.nils.store.list()).some((photo) => photo.name === "after.jpg"));
  await settled();
  expect((await s.cleo.store.list()).map((photo) => photo.name)).not.toContain("after.jpg");
  // The album did not move: same key, and the link others were given still works.
  expect(savedAlbum(s.anna, { folderId: s.folderId }).albumKeys?.[0]?.id).toBe(oldKeyId);
  const invite = (await s.anna.store.folders()).folders[0]?.invite?.code;
  expect(invite).toBe(s.inviteCode);

  await s.cleo.store.ask({ code: s.inviteCode, owner: identityOf(s.anna) });
  let requesterKey = "";
  await until(async () => {
    requesterKey = (await s.anna.store.requests()).requests[0]?.requesterKey ?? "";
    return requesterKey !== "";
  });
  expect((await s.anna.store.respond(s.folderId, requesterKey, true, "member"))[0]).toBeNull();
  await until(async () => (await s.cleo.store.list()).some((photo) => photo.name === "after.jpg"));
  await Promise.all([s.anna.store.close(), s.nils.store.close(), s.cleo.store.close()]);
}, 60_000);
