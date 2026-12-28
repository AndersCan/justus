/**
 * A Remove that stops halfway, off the lists but not yet noted as removed, is owed. The
 * Admin's phone finishes it, after a restart or without one, and the removed person gets no
 * photos added in between or afterwards.
 */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";

interface PhoneOptions {
  deviceName: string;
  owedRetryMs?: number;
}

interface SavedAlbumOptions {
  folderId: string;
}

interface SavedAlbum {
  invited?: string[];
  invitedRoles?: Record<string, string>;
  offerOwed?: Record<string, unknown>;
  id: string;
  shareKey: string;
  moveOwed?: string[];
}

type Hub = ReturnType<typeof createFakeHub>;
type Phone = ReturnType<typeof phone>;
type PhoneDeps = Phone["deps"];

/** Every write of the removed note fails on this phone while `isStuck`, as on a full disk. */
async function stopAtNote(deps: PhoneDeps, options: SavedAlbumOptions) {
  const { shareKey } = savedAlbum(deps, options);
  const [failed, drive] = await deps.drives.open(shareKey, {
    albumKey: albumKeyFor(deps, { driveKey: shareKey }),
  });
  if (failed) throw failed;
  const stop = { isStuck: true };
  const put = drive.put.bind(drive);
  drive.put = (...args: Parameters<typeof put>) =>
    stop.isStuck && args[0] === "/removed-people.json"
      ? Promise.reject(new Error("disk full"))
      : put(...args);
  return stop;
}

function phone(hub: Hub, options: PhoneOptions) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({
    hub,
    node,
    deviceName: options.deviceName,
    server: new FakeLoopbackServer(),
    owedRetryMs: options.owedRetryMs,
  });
  deps.isFriend = () => true;
  return { deps, store: createPhotoStore(deps) };
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  await expect.poll(done, { timeout: 15_000, interval: 20 }).toBe(true);
}

function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 300));
}

/** The album as the phone saved it. */
function savedAlbum(deps: PhoneDeps, options: SavedAlbumOptions): SavedAlbum {
  const saved: { folders: SavedAlbum[] } = JSON.parse(
    deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"),
  );
  const album = saved.folders.find((folder) => folder.id === options.folderId);
  if (!album) throw new Error("album not saved");
  return album;
}

function identityOf(holder: Phone): string {
  return (holder.store.debugState() as { identityDrive: string }).identityDrive;
}

/** Anna made the album; Nils and Cleo joined through the invite. Anna's phone takes `anna`'s options. */
async function threeInAlbum(anna: Omit<PhoneOptions, "deviceName">) {
  const hub = createFakeHub();
  const annaPhone = phone(hub, { deviceName: "Anna", ...anna });
  const nils = phone(hub, { deviceName: "Nils" });
  const cleo = phone(hub, { deviceName: "Cleo" });
  for (const member of [annaPhone, nils, cleo]) await member.store.ready();
  const created = await annaPhone.store.createFolder("Trip");
  const [, createdBody] = created;
  if (!createdBody) throw new Error("album not created");
  const folderId = createdBody.folder.id;
  const inviteCode = createdBody.folder.invite?.code;
  if (inviteCode === undefined) throw new Error("no invite");
  let cleoKey = "";
  for (const joiner of [nils, cleo]) {
    await joiner.store.ask({ code: inviteCode, owner: identityOf(annaPhone) });
    let requesterKey = "";
    await until(async () => {
      requesterKey = (await annaPhone.store.requests()).requests[0]?.requesterKey ?? "";
      return requesterKey !== "";
    });
    expect((await annaPhone.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
    if (joiner === cleo) cleoKey = requesterKey;
    await until(async () => (await joiner.store.folders()).folders.length === 1);
  }
  const cleoId = (await cleo.store.folders()).folders[0]?.id ?? "";
  await annaPhone.store.setActive(folderId);
  await cleo.store.setActive(cleoId);
  await nils.store.setActive((await nils.store.folders()).folders[0]?.id ?? "");
  return { hub, anna: annaPhone, nils, cleo, folderId, cleoKey, inviteCode };
}

async function namesOn(holder: Pick<Phone, "store">): Promise<string[]> {
  return (await holder.store.list()).map((photo) => photo.name).toSorted();
}

for (const how of ["after a restart", "without a restart"] as const) {
  it(`a removal that stopped halfway is finished ${how}`, async () => {
    const album = await threeInAlbum({ owedRetryMs: 50 });
    await album.anna.store.addBytes("before.jpg", new Uint8Array([1, 2, 3]));
    await until(async () => (await album.cleo.store.list()).length === 1);

    const stop = await stopAtNote(album.anna.deps, { folderId: album.folderId });
    const [failed] = await album.anna.store.removeMember(album.folderId, album.cleoKey);
    expect(failed?.message).toContain("Cannot remove");
    let anna = album.anna;
    expect(savedAlbum(anna.deps, { folderId: album.folderId }).moveOwed).toEqual([album.cleoKey]);
    if (how === "after a restart") {
      await anna.store.close();
      const deps = restarted(anna.deps);
      anna = { deps, store: createPhotoStore(deps) };
      stop.isStuck = false;
      await anna.store.ready();
    }
    stop.isStuck = false;
    await until(() => savedAlbum(anna.deps, { folderId: album.folderId }).moveOwed === undefined);
    // Cleo is told, so the album stops there.
    await until(
      async () => (await album.cleo.store.folders()).folders[0]?.notice?.kind === "removed",
    );

    await anna.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
    await until(async () => (await namesOn(album.nils)).includes("after.jpg"));
    await settled();
    expect(await namesOn(album.cleo)).not.toContain("after.jpg");
    expect(await namesOn(album.nils)).toEqual(["after.jpg", "before.jpg"]);
    expect(await namesOn(anna)).toEqual(["after.jpg", "before.jpg"]);
    await Promise.all([anna, album.nils, album.cleo].map((each) => each.store.close()));
  }, 60_000);
}

it("a person let in again while their removal is unfinished gets in only by asking again", async () => {
  const album = await threeInAlbum({});
  function saved() {
    return savedAlbum(album.anna.deps, { folderId: album.folderId });
  }
  const stop = await stopAtNote(album.anna.deps, { folderId: album.folderId });
  await album.anna.store.removeMember(album.folderId, album.cleoKey);
  expect(saved().moveOwed).toEqual([album.cleoKey]);

  function letIn() {
    return album.anna.store.respond(album.folderId, album.cleoKey, true, "member");
  }
  expect((await letIn())[0]?.code).toBe(PhotoError.ALBUM_NOT_CHANGED);
  expect(saved().moveOwed).toEqual([album.cleoKey]);

  // The disk has room again: the same tap finishes the removal first, and Cleo has not asked.
  stop.isStuck = false;
  expect((await letIn())[0]).not.toBeNull();
  expect(saved().moveOwed).toBeUndefined();
  expect((await album.anna.store.status()).members).toHaveLength(2);
  for (const member of [album.anna, album.nils, album.cleo]) await member.store.close();
}, 60_000);

it("an invite sent while a removal is unfinished lets nobody in, and one from before stays", async () => {
  const album = await threeInAlbum({});
  const kim = phone(album.hub, { deviceName: "Kim" });
  const liv = phone(album.hub, { deviceName: "Liv" });
  await Promise.all([kim.store.ready(), liv.store.ready()]);
  function invite(person: Phone, options: { role: "reader" | "member" }) {
    return album.anna.store.offerAlbum(album.folderId, identityOf(person), options.role);
  }
  expect((await invite(liv, { role: "reader" }))[0]).toBeNull();
  await stopAtNote(album.anna.deps, { folderId: album.folderId });
  await album.anna.store.removeMember(album.folderId, album.cleoKey);

  expect((await invite(kim, { role: "reader" }))[0]?.code).toBe(PhotoError.FRIEND_UNREACHABLE);
  expect((await invite(liv, { role: "member" }))[0]?.code).toBe(PhotoError.FRIEND_UNREACHABLE);
  // Kim's phone has the card: the invite did reach it.
  expect((await kim.store.folders()).offers).toHaveLength(1);
  const saved = savedAlbum(album.anna.deps, { folderId: album.folderId });
  expect(saved.invited).toEqual([identityOf(liv)]);
  expect(saved.invitedRoles).toEqual({ [identityOf(liv)]: "reader" });
  expect((await album.anna.store.folders()).folders[0]?.waitingFor).toBeUndefined();
  const phones = [album.anna, album.nils, album.cleo, kim, liv];
  await Promise.all(phones.map((each) => each.store.close()));
}, 60_000);

it("a removed or departed person's standing invitation ends with their place in the album", async () => {
  for (const how of ["removed", "left"] as const) {
    const album = await threeInAlbum({});
    const cleo = identityOf(album.cleo);
    function saved() {
      return savedAlbum(album.anna.deps, { folderId: album.folderId });
    }
    expect((await album.anna.store.offerAlbum(album.folderId, cleo, "member"))[0]).toBeNull();
    expect(saved().invited).toContain(cleo);
    if (how === "removed") {
      expect((await album.anna.store.removeMember(album.folderId, album.cleoKey))[0]).toBeNull();
    } else {
      await album.cleo.store.leaveAlbum((await album.cleo.store.folders()).folders[0]?.id ?? "");
    }
    await until(async () => (await album.anna.store.status()).members.length === 2);
    await until(() => !(saved().invited ?? []).includes(cleo));
    expect(saved().invitedRoles?.[cleo]).toBeUndefined();
    for (const member of [album.anna, album.nils, album.cleo]) await member.store.close();
  }
}, 60_000);

it("an invite still being sent to somebody when they are removed ends with their place in the album", async () => {
  const album = await threeInAlbum({});
  const cleo = identityOf(album.cleo);
  const { network } = album.cleo.deps;
  const sendAnswer = network.sendAnswer.bind(network);
  const answer = { isHeld: true, wasHeld: false };
  network.sendAnswer = (...args: Parameters<typeof sendAnswer>) => {
    if (args[1].kind !== "offerSeen" || !answer.isHeld) return sendAnswer(...args);
    answer.wasHeld = true;
    return true;
  };
  const sending = album.anna.store.offerAlbum(album.folderId, cleo, "member");
  await until(() => answer.wasHeld);

  expect((await album.anna.store.removeMember(album.folderId, album.cleoKey))[0]).toBeNull();
  answer.isHeld = false;

  expect((await sending)[0]?.code).toBe(PhotoError.FRIEND_UNREACHABLE);
  const saved = savedAlbum(album.anna.deps, { folderId: album.folderId });
  expect([saved.invited, saved.offerOwed]).toEqual([undefined, undefined]);
  // Without a new invite their ask waits for the Admin's yes, also after a restart.
  await album.cleo.store.ask({ code: album.inviteCode, owner: identityOf(album.anna) });
  await album.anna.store.close();
  const again = createPhotoStore(restarted(album.anna.deps));
  await again.ready();
  await again.setActive(album.folderId);
  await until(async () => (await again.requests()).requests.length === 1);
  const [request] = (await again.requests()).requests;
  expect(request).toMatchObject({ requesterIdentity: cleo, removedEarlier: { name: "Cleo" } });
  expect((await again.status()).members).toHaveLength(2);
  await Promise.all([again, album.nils.store, album.cleo.store].map((each) => each.close()));
}, 60_000);
