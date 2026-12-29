/** The albums of a person whose new phone took the place of the lost one, on fake devices. */
import { expect, it } from "vite-plus/test";
import {
  addComputer,
  addPhoto,
  albumOnMac,
  albumsOn,
  answerQuestion,
  bringBack,
  type Device,
  photosOn,
  start,
  startAgain,
  stop,
  WAIT,
} from "../fakes/fake-devices.ts";
import { fakeStoreDeps, joinAsMember } from "../fakes/fake-store-deps.ts";
import { addPhotoWithSmallCopy } from "../fakes/lost-phone.ts";
import { PhotoError } from "../../src/photo-error.ts";

async function noticeOn(device: Device): Promise<string | undefined> {
  const [album] = await albumsOn(device);
  return album?.notice?.kind;
}

/** The computer brings the person's albums to a new phone, and the phone before says yes. */
async function replacedBy(scene: Awaited<ReturnType<typeof albumWithPhotos>>, before: Device) {
  const { hub, mac } = scene;
  const fresh = await start(fakeStoreDeps({ hub, deviceName: "Ben" }));
  await bringBack(fresh, { computer: mac });
  await expect.poll(async () => (await albumsOn(fresh)).length, WAIT).toBeGreaterThan(0);
  await answerQuestion(before, { isMine: true });
  await expect.poll(async () => (await albumsOn(fresh))[0]?.role, WAIT).toBe("member");
  return fresh;
}

async function albumWithPhotos() {
  const scene = await albumOnMac();
  await addPhoto(scene.ada, { name: "a.jpg" });
  await addPhoto(scene.ben, { name: "old.jpg" });
  await expect.poll(() => photosOn(scene.ada), WAIT).toEqual(["a.jpg", "old.jpg"]);
  await expect.poll(() => photosOn(scene.mac), WAIT).toEqual(["a.jpg", "old.jpg"]);
  return scene;
}

/** Ben's new phone is in place, with a photo of its own. */
async function newPhoneInPlace() {
  const scene = await albumWithPhotos();
  const fresh = await replacedBy(scene, scene.ben);
  await addPhoto(fresh, { name: "new.jpg" });
  await expect.poll(() => photosOn(scene.ada), WAIT).toEqual(["a.jpg", "new.jpg", "old.jpg"]);
  return { ...scene, fresh };
}

async function newAlbumOf(admin: Device, name: string) {
  const [failed, created] = await admin.store.createFolder(name);
  if (failed) throw failed;
  return created.folder;
}

async function oldPhotoOn(device: Device) {
  const photos = await device.store.list({ all: true });
  return photos.find(({ name, fromOldPhone }) => name === "old.jpg" && fromOldPhone);
}

async function albumNames(device: Device): Promise<string[]> {
  return (await albumsOn(device)).map(({ name }) => name).toSorted();
}

interface RemoveOptions {
  id: string;
  person: string | undefined;
}

async function removePerson(admin: Device, options: RemoveOptions): Promise<void> {
  const { id, person } = options;
  async function keyOf(): Promise<string | undefined> {
    const { members } = await admin.store.status();
    return members.find(({ identity }: { identity?: string }) => identity === person)?.key;
  }
  await expect.poll(keyOf, WAIT).toBeDefined();
  expect((await admin.store.removeMember(id, (await keyOf()) ?? ""))[0]).toBeNull();
}

it("joins a new album, also for the computer and the next new phone", async () => {
  const scene = await newPhoneInPlace();
  const { ada, fresh, mac } = scene;
  const { id, shareKey } = await newAlbumOf(ada, "Second");
  await addPhoto(ada, { name: "second.jpg", album: id });
  await joinAsMember(ada.store, id, fresh.store, shareKey);
  await expect.poll(() => photosOn(fresh), WAIT).toContain("second.jpg");
  await expect.poll(() => photosOn(mac), WAIT).toContain("second.jpg");

  const next = await replacedBy(scene, fresh);
  await expect.poll(() => albumNames(next), WAIT).toEqual(["Second", "Shared"]);
  async function roles(): Promise<string[]> {
    return (await albumsOn(next)).map(({ role }) => role);
  }
  await expect.poll(roles, WAIT).toEqual(["member", "member"]);
  await expect.poll(() => photosOn(next), WAIT).toContain("second.jpg");
}, 90_000);

it("lets others into an album it makes", async () => {
  const { ada, fresh, mac } = await newPhoneInPlace();
  const { id, shareKey } = await newAlbumOf(fresh, "Third");
  await addPhoto(fresh, { name: "third.jpg", album: id });
  await joinAsMember(fresh.store, id, ada.store, shareKey);
  await expect.poll(() => photosOn(ada), WAIT).toContain("third.jpg");
  await expect.poll(() => photosOn(mac), WAIT).toContain("third.jpg");
}, 60_000);

it("joins and makes albums while it waits, until the old phone says no", async () => {
  const { hub, ada, ben, mac } = await albumWithPhotos();
  const fresh = await start(fakeStoreDeps({ hub, deviceName: "Ben" }));
  await bringBack(fresh, { computer: mac });
  await expect.poll(async () => (await albumsOn(fresh)).length, WAIT).toBe(1);
  const second = await newAlbumOf(ada, "Second");
  await addPhoto(ada, { name: "second.jpg", album: second.id });
  await joinAsMember(ada.store, second.id, fresh.store, second.shareKey);
  await expect.poll(() => photosOn(fresh), WAIT).toContain("second.jpg");
  const third = await newAlbumOf(fresh, "Third");
  await addPhoto(fresh, { name: "third.jpg", album: third.id });
  await joinAsMember(fresh.store, third.id, ada.store, third.shareKey);
  await expect.poll(() => photosOn(ada), WAIT).toContain("third.jpg");
  expect(await albumNames(mac)).toEqual(["Shared"]);
  const tower = await start(fakeStoreDeps({ hub, deviceName: "Tower", isComputer: true }));
  await addComputer(fresh, { computer: tower });
  await expect.poll(() => photosOn(tower), WAIT).toContain("second.jpg");

  await answerQuestion(ben, { isMine: false });
  await new Promise((done) => setTimeout(done, 1_000));
  await addPhoto(ada, { name: "after-no.jpg", album: second.id });
  await new Promise((done) => setTimeout(done, 2_000));
  expect(await photosOn(fresh)).not.toContain("after-no.jpg");
  expect(await photosOn(tower)).not.toContain("after-no.jpg");
}, 90_000);

it("has every photo again after a Remove and a new invitation, as the computer has", async () => {
  const { ada, ben, mac, fresh, id, shareKey } = await newPhoneInPlace();
  const person = ben.store.identity();
  await removePerson(ada, { id, person });
  await expect.poll(() => noticeOn(fresh), WAIT).toBe("removed");
  await expect.poll(() => noticeOn(mac), WAIT).toBe("removed");
  await addPhoto(ada, { name: "secret.jpg" });
  await new Promise((done) => setTimeout(done, 1_500));
  expect(await photosOn(fresh)).not.toContain("secret.jpg");
  expect(await photosOn(mac)).not.toContain("secret.jpg");

  await joinAsMember(ada.store, id, fresh.store, shareKey);
  const all = ["a.jpg", "new.jpg", "old.jpg", "secret.jpg"];
  for (const device of [ada, fresh, mac]) {
    await expect.poll(() => photosOn(device), WAIT).toEqual(all);
    expect(await noticeOn(device)).toBeUndefined();
  }
  await addPhoto(fresh, { name: "again.jpg" });
  await expect.poll(() => photosOn(ada), WAIT).toContain("again.jpg");
  await expect.poll(() => photosOn(mac), WAIT).toContain("again.jpg");
  expect((await ada.store.status()).members).toHaveLength(2);

  await removePerson(ada, { id, person });
  await expect.poll(() => noticeOn(fresh), WAIT).toBe("removed");
  await expect.poll(() => noticeOn(mac), WAIT).toBe("removed");
}, 120_000);

it("the second new phone in a chain is removed, and invited again", async () => {
  const scene = await newPhoneInPlace();
  const { ada, ben, mac, fresh, id, shareKey } = scene;
  const next = await replacedBy(scene, fresh);
  await addPhoto(next, { name: "third.jpg" });
  await expect.poll(() => photosOn(ada), WAIT).toContain("third.jpg");
  await removePerson(ada, { id, person: ben.store.identity() });
  await expect.poll(() => noticeOn(next), WAIT).toBe("removed");
  await expect.poll(() => noticeOn(mac), WAIT).toBe("removed");
  const again = await startAgain(next);
  expect(await noticeOn(again)).toBe("removed");

  await addPhoto(ada, { name: "later.jpg" });
  await joinAsMember(ada.store, id, again.store, shareKey);
  const all = ["a.jpg", "later.jpg", "new.jpg", "old.jpg", "third.jpg"];
  for (const device of [ada, again, mac]) {
    await expect.poll(() => photosOn(device), WAIT).toEqual(all);
    expect(await noticeOn(device)).toBeUndefined();
  }
}, 120_000);

it("gives a new computer the albums it only looks at while the Admin is off", async () => {
  const { hub, ada, ben, mac } = await albumWithPhotos();
  const fresh = await start(fakeStoreDeps({ hub, deviceName: "Ben" }));
  await bringBack(fresh, { computer: mac });
  await expect.poll(() => photosOn(fresh), WAIT).toEqual(["a.jpg", "old.jpg"]);
  await stop(ada);
  await answerQuestion(ben, { isMine: true });
  const tower = await start(fakeStoreDeps({ hub, deviceName: "Tower", isComputer: true }));
  await addComputer(fresh, { computer: tower });
  const computers = await fresh.store.computers();
  function left(): unknown {
    // The first computer has the album already.
    const listed: { identity: string; saves?: unknown }[] = computers.read().computers;
    return listed.find((each) => each.identity === tower.store.identity())?.saves;
  }
  await expect.poll(left, WAIT).toMatchObject({ albumsLeft: 1 });
  await expect.poll(() => photosOn(tower), WAIT).toEqual(["a.jpg", "old.jpg"]);
  await expect.poll(left, WAIT).toMatchObject({ albumsLeft: 0 });
}, 60_000);

it("sends out no photo of the old phone once the Admin removes the person, though it was sent before", async () => {
  const scene = await albumOnMac();
  await addPhoto(scene.ada, { name: "a.jpg" });
  await addPhotoWithSmallCopy(scene.ben, { name: "old.jpg" });
  await expect.poll(() => photosOn(scene.mac), WAIT).toEqual(["a.jpg", "old.jpg"]);
  const fresh = await replacedBy(scene, scene.ben);
  await expect.poll(async () => (await oldPhotoOn(fresh)) !== undefined, WAIT).toBe(true);
  const kept = await oldPhotoOn(fresh);
  if (!kept) throw new Error("old.jpg is not listed");
  const [folder] = await albumsOn(fresh);
  const share = { folderId: folder.id, batch: "one", memberKey: kept.member.key };
  const [before, file] = await fresh.store.copyOut(kept.id, share);
  expect(before?.code).toBeUndefined();
  expect(file).toBeDefined();

  await removePerson(scene.ada, { id: scene.id, person: scene.ben.store.identity() });
  await expect.poll(() => noticeOn(fresh), WAIT).toBe("removed");
  const [after] = await fresh.store.copyOut(kept.id, share);
  expect(after?.code).toBe(PhotoError.NOT_FOUND);
}, 90_000);
