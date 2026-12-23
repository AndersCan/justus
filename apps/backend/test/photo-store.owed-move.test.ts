/**
 * When a member is removed and the key change for the album is cut short, the move is owed.
 * The Admin's phone tries it again, after a restart or without one, so photos added afterwards
 * are not shared with the removed member.
 */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";

interface PhoneOptions {
  deviceName: string;
  cut?: CutShort;
  owedRetryMs?: number;
}

interface CutShort {
  armed?: boolean;
  firstKey?: string;
  abandoned?: string;
  /** Cut every open of a key made while armed, until this is cleared. */
  stuck?: boolean;
  stuckKeys?: string[];
}

interface SavedAlbumOptions {
  folderId: string;
}

interface SavedAlbum {
  invited?: string[];
  invitedRoles?: Record<string, string>;
  id: string;
  albumKeys?: { id: string }[];
  moveOwed?: string[];
}

type Hub = ReturnType<typeof createFakeHub>;
type Phone = ReturnType<typeof phone>;
type PhoneDeps = Phone["deps"];
type Drives = DriveStore;
type OpenOptions = Parameters<DriveStore["open"]>[1];

/** Fails the one open on the new key of a key change, once `cut.armed` is set. Every other call is the real store's. */
function cutMoveDrives(deps: PhoneDeps, cut: CutShort): Drives {
  const drives: Drives = Object.create(deps.drives);
  drives.newAlbumKey = () => {
    const made = deps.drives.newAlbumKey();
    if (!made[0] && cut.armed && cut.firstKey === undefined) cut.firstKey = made[1].key;
    const madeWhileStuck = !made[0] && cut.armed === true && cut.stuck === true;
    if (madeWhileStuck) (cut.stuckKeys ??= []).push(made[1].key);
    return made;
  };
  drives.open = (key: string, options: OpenOptions) => {
    const hex = options.albumKey ? Buffer.from(options.albumKey).toString("hex") : undefined;
    const isStuckKey = hex !== undefined && (cut.stuckKeys ?? []).includes(hex);
    const isFirstKey = cut.abandoned === undefined && hex !== undefined && hex === cut.firstKey;
    const isCut = cut.stuck === true ? isStuckKey : isFirstKey;
    if (isCut) {
      cut.abandoned = key;
      return Promise.resolve([new Error("cut short"), null]);
    }
    return deps.drives.open(key, options);
  };
  return drives;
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
  const store = createPhotoStore(
    options.cut ? { ...deps, drives: cutMoveDrives(deps, options.cut) } : deps,
  );
  return { deps, store };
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

it("a removal whose key change was cut short is finished after a restart", async () => {
  const cut: CutShort = {};
  const album = await threeInAlbum({ cut });
  await album.anna.store.addBytes("before.jpg", new Uint8Array([1, 2, 3]));
  await until(async () => (await album.cleo.store.list()).length === 1);
  const oldKeyId = savedAlbum(album.anna.deps, { folderId: album.folderId }).albumKeys?.[0]?.id;
  expect(oldKeyId).toBeDefined();

  cut.armed = true;
  await album.anna.store.removeMember(album.folderId, album.cleoKey);
  await until(() => cut.abandoned !== undefined);
  await album.anna.store.close();

  const annaDeps = restarted(album.anna.deps);
  const anna = createPhotoStore(annaDeps);
  await anna.ready();
  await until(
    () => savedAlbum(annaDeps, { folderId: album.folderId }).albumKeys?.[0]?.id !== oldKeyId,
  );
  await until(() => savedAlbum(annaDeps, { folderId: album.folderId }).moveOwed === undefined);

  await anna.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
  await until(async () =>
    (await album.nils.store.list()).some((photo) => photo.name === "after.jpg"),
  );
  await settled();
  expect((await album.cleo.store.list()).map((photo) => photo.name)).not.toContain("after.jpg");
  await Promise.all([anna.close(), album.nils.store.close(), album.cleo.store.close()]);
}, 60_000);

it("a removal whose key change was cut short is tried again without a restart", async () => {
  const cut: CutShort = {};
  const album = await threeInAlbum({ cut, owedRetryMs: 50 });
  await album.anna.store.addBytes("before.jpg", new Uint8Array([1, 2, 3]));
  await until(async () => (await album.cleo.store.list()).length === 1);
  const oldKeyId = savedAlbum(album.anna.deps, { folderId: album.folderId }).albumKeys?.[0]?.id;
  expect(oldKeyId).toBeDefined();

  cut.armed = true;
  await album.anna.store.removeMember(album.folderId, album.cleoKey);
  await until(() => cut.abandoned !== undefined);
  await until(
    () => savedAlbum(album.anna.deps, { folderId: album.folderId }).albumKeys?.[0]?.id !== oldKeyId,
  );
  await until(
    () => savedAlbum(album.anna.deps, { folderId: album.folderId }).moveOwed === undefined,
  );

  await album.anna.store.addBytes("after.jpg", new Uint8Array([4, 5, 6]));
  await until(async () =>
    (await album.nils.store.list()).some((photo) => photo.name === "after.jpg"),
  );
  await settled();
  expect((await album.cleo.store.list()).map((photo) => photo.name)).not.toContain("after.jpg");
  await Promise.all([album.anna.store.close(), album.nils.store.close(), album.cleo.store.close()]);
}, 60_000);

it("a person let in again while the key change is owed gets in only once it is done", async () => {
  const cut: CutShort = { stuck: true };
  const album = await threeInAlbum({ cut });
  function saved() {
    return savedAlbum(album.anna.deps, { folderId: album.folderId });
  }
  const oldKeyId = saved().albumKeys?.[0]?.id;
  expect(oldKeyId).toBeDefined();
  cut.armed = true;
  await album.anna.store.removeMember(album.folderId, album.cleoKey);
  expect(saved().moveOwed).toEqual([album.cleoKey]);

  function letIn() {
    return album.anna.store.respond(album.folderId, album.cleoKey, true, "member");
  }
  expect((await letIn())[0]?.code).toBe(PhotoError.ALBUM_NOT_CHANGED);
  expect(saved().moveOwed).toEqual([album.cleoKey]);

  // The keys open again: the same tap makes the owed change first.
  cut.stuck = false;
  await letIn();
  expect(saved().moveOwed).toBeUndefined();
  expect(saved().albumKeys?.[0]?.id).not.toBe(oldKeyId);
  for (const member of [album.anna, album.nils, album.cleo]) await member.store.close();
}, 60_000);

it("an invite sent while the key change is owed lets nobody in, and one from before stays", async () => {
  const cut: CutShort = { stuck: true };
  const album = await threeInAlbum({ cut });
  const kim = phone(album.hub, { deviceName: "Kim" });
  const liv = phone(album.hub, { deviceName: "Liv" });
  await Promise.all([kim.store.ready(), liv.store.ready()]);
  function invite(person: Phone, options: { role: "reader" | "member" }) {
    return album.anna.store.offerAlbum(album.folderId, identityOf(person), options.role);
  }
  expect((await invite(liv, { role: "reader" }))[0]).toBeNull();
  cut.armed = true;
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
