/** Sharing off for one person: on their computer, on their new phone, after restarts, and once the Admin's phone is lost. On fake devices. */
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { PhotoError } from "../../src/photo-error.ts";
import {
  addComputer,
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
import { fakeStoreDeps, joinAsMember, restarted } from "../fakes/fake-store-deps.ts";
import { createFakeHub } from "../fakes/fake-world.ts";
import { albumOfNewPhone, closeDevices, lostPhone, putOwnPhoto } from "../fakes/lost-phone.ts";
import { photoOf } from "../originals-files.ts";

afterEach(closeDevices);

/** Ada's Originals album with Ben in it, Ben's computer, and a photo of Ada's on the computer. */
async function originalsOnMac() {
  const hub = createFakeHub();
  const [ada, ben, mac] = await Promise.all([
    start(fakeStoreDeps({ hub, deviceName: "Ada" })),
    start(fakeStoreDeps({ hub, deviceName: "Ben" })),
    start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true })),
  ]);
  const [failed, created] = await ada.store.createFolder("Shared", { kind: "originals" });
  if (failed) throw failed;
  const { id, shareKey } = created.folder;
  await joinAsMember(ada.store, id, ben.store, shareKey);
  await addComputer(ben, { computer: mac });
  await putOwnPhoto(ada, { name: "a.jpg", picture: photoOf(4, 1) });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["a.jpg"]);
  return { hub, ada, ben, mac };
}

async function folderOn(device: Device) {
  const [album] = await albumsOn(device);
  if (!album) throw new Error("no album on this device");
  return album;
}

/** What this device's person has, as its album says it. */
async function offOn(device: Device): Promise<true | undefined> {
  return (await folderOn(device)).isSharingOff;
}

interface OffOnAdminOptions {
  person: string;
}

/** The key of the one person in the album besides the Admin, as the Admin's phone lists it. */
async function bensKey(admin: Device): Promise<string> {
  const { members }: { members: { key: string; admin?: boolean }[] } = await admin.store.status();
  const other = members.find((member) => !member.admin);
  if (!other) throw new Error("nobody but the Admin is in the album");
  return other.key;
}

/** What the Admin's lists say of the person, on the Admin's phone. */
async function offOnAdmin(admin: Device, options: OffOnAdminOptions): Promise<true | undefined> {
  const { members }: { members: { key: string; isSharingOff?: true }[] } =
    await admin.store.status();
  return members.find((member) => member.key === options.person)?.isSharingOff;
}

interface SetSharingOptions {
  person: string;
  isOn: boolean;
}

/** Turns Sharing on or off for a person, on the Admin's phone, in its own album. */
async function setSharing(admin: Device, options: SetSharingOptions): Promise<void> {
  const { id: folderId } = await folderOn(admin);
  const [error] = await admin.store.setSharing({
    folderId,
    memberKey: options.person,
    isOn: options.isOn,
  });
  expect(error).toBeNull();
}

/** Ben's phone is lost and a new one replaces it, which the old phone says yes to. Sharing is off for Ben, and Ben's new phone has a drive of its own. */
async function replacedPerson() {
  const scene = await originalsOnMac();
  await setSharing(scene.ada, { person: await bensKey(scene.ada), isOn: false });
  await expect.poll(() => offOn(scene.mac), WAIT).toBe(true);

  const fresh = await start(fakeStoreDeps({ hub: scene.hub, deviceName: "Ben" }));
  await bringBack(fresh, { computer: scene.mac });
  await expect.poll(async () => (await albumsOn(fresh)).length, WAIT).toBe(1);
  await expect.poll(() => offOn(fresh), WAIT).toBe(true);
  await answerQuestion(scene.ben, { isMine: true });
  await expect.poll(async () => (await folderOn(fresh)).role, WAIT).toBe("member");
  await putOwnPhoto(fresh, { name: "new.jpg" });
  await expect.poll(() => photosOn(scene.ada), WAIT).toContain("new.jpg");
  return { ...scene, fresh };
}

it("the person's computer refuses the Admin's photo while Sharing is off, and sends it once on", async () => {
  const { ada, mac } = await originalsOnMac();
  const { id: folderId } = await folderOn(mac);
  const photo = (await mac.store.list({ all: true })).find(({ name }) => name === "a.jpg");
  if (!photo) throw new Error("a.jpg is not on the computer");
  const share = { folderId, batch: "one", memberKey: photo.member.key };
  expect((await mac.store.copyOut(photo.id, share))[0]).toBeNull();

  await setSharing(ada, { person: await bensKey(ada), isOn: false });
  await expect.poll(() => offOn(mac), WAIT).toBe(true);
  const [refused] = await mac.store.copyOut(photo.id, { ...share, batch: "two" });
  expect(refused?.code).toBe(PhotoError.NOT_FOUND);

  await setSharing(ada, { person: await bensKey(ada), isOn: true });
  await expect.poll(() => offOn(mac), WAIT).toBeUndefined();
  expect((await mac.store.copyOut(photo.id, { ...share, batch: "three" }))[0]).toBeNull();
}, 60_000);

it("with Sharing off the person's computer still sends out what they added on their phone", async () => {
  const { ada, ben, mac } = await originalsOnMac();
  await setSharing(ada, { person: await bensKey(ada), isOn: false });
  await expect.poll(() => offOn(mac), WAIT).toBe(true);
  await putOwnPhoto(ben, { name: "b.jpg", picture: photoOf(4, 2) });
  await expect.poll(() => photosOn(mac), WAIT).toContain("b.jpg");

  const photos = await mac.store.list({ all: true });
  const own = photos.find(({ name }) => name === "b.jpg");
  if (!own) throw new Error("b.jpg is not on the computer");
  expect(own.isOfPerson).toBe(true);
  expect(photos.find(({ name }) => name === "a.jpg")?.isOfPerson).toBeUndefined();
  const { id: folderId } = await folderOn(mac);
  const share = { folderId, batch: "own", memberKey: own.member.key };
  expect((await mac.store.copyOut(own.id, share))[0]).toBeNull();
}, 60_000);

it("the new phone of the person has Sharing off, and turning it on reaches every drive and the computer", async () => {
  const scene = await replacedPerson();
  const benKey = await bensKey(scene.ada);
  await expect.poll(() => offOnAdmin(scene.ada, { person: benKey }), WAIT).toBe(true);
  expect(await offOn(scene.fresh)).toBe(true);

  await setSharing(scene.ada, { person: benKey, isOn: true });
  await expect.poll(() => offOnAdmin(scene.ada, { person: benKey }), WAIT).toBeUndefined();
  await expect.poll(() => offOn(scene.fresh), WAIT).toBeUndefined();
  await expect.poll(() => offOn(scene.mac), WAIT).toBeUndefined();
}, 60_000);

/** What each entry of Ben on the Admin's list says: his two phones are two people there until the Admin's phone knows better. */
async function bensOn(admin: Device): Promise<{ key: string; isOff: boolean }[]> {
  const { members }: { members: { key: string; admin?: boolean; isSharingOff?: true }[] } =
    await admin.store.status();
  const others = members.filter((member) => !member.admin);
  return others.map((member) => ({ key: member.key, isOff: member.isSharingOff === true }));
}

/** Ben has a new phone and Sharing off, and only Ada's phone is on, which knows nothing of Ben's new phone but that its drive is on the list. */
async function unawareAdmin() {
  const { ada, ben, mac, fresh } = await replacedPerson();
  await expect.poll(async () => (await bensOn(ada)).length, WAIT).toBe(1);
  for (const device of [ada, ben, mac, fresh]) await stop(device);
  for (const file of ["new-phones.json", "new-phones.json.last"]) {
    ada.deps.fs.rmSync(join(ada.deps.storageDir, file), { force: true });
  }
  const alone = await start(restarted(ada.deps));
  await expect
    .poll(async () => (await bensOn(alone)).map(({ isOff }) => isOff), WAIT)
    .toEqual([true, true]);
  return { ada: alone, mac, fresh };
}

it("an Admin's phone that doesn't know two entries are one person can still turn it on for all their devices", async () => {
  const { ada, ...bens } = await unawareAdmin();
  for (const { key } of await bensOn(ada)) await setSharing(ada, { person: key, isOn: true });
  const [mac, fresh] = [
    await start(restarted(bens.mac.deps)),
    await start(restarted(bens.fresh.deps)),
  ];
  await expect.poll(() => offOn(mac), WAIT).toBeUndefined();
  await expect.poll(() => offOn(fresh), WAIT).toBeUndefined();
}, 60_000);

it.each([
  ["first", 0],
  ["second", 1],
])(
  "turned on for only the %s of the two, the Admin sees it off once the phone knows, and one tap turns it on",
  async (_which, turnedOn) => {
    const { ada, ...bens } = await unawareAdmin();
    const { key = "" } = (await bensOn(ada))[turnedOn] ?? {};
    await setSharing(ada, { person: key, isOn: true });
    const [mac, fresh] = [
      await start(restarted(bens.mac.deps)),
      await start(restarted(bens.fresh.deps)),
    ];
    await expect.poll(() => bensOn(ada), WAIT).toEqual([{ key: expect.any(String), isOff: true }]);
    await expect.poll(() => offOn(fresh), WAIT).toBe(true);

    await setSharing(ada, { person: await bensKey(ada), isOn: true });
    await expect.poll(() => bensOn(ada), WAIT).toEqual([{ key: expect.any(String), isOff: false }]);
    await expect.poll(() => offOn(fresh), WAIT).toBeUndefined();
    await expect.poll(() => offOn(mac), WAIT).toBeUndefined();
  },
  60_000,
);

it("after a restart of the computer and the new phone it is still off", async () => {
  const scene = await replacedPerson();
  const mac = await startAgain(scene.mac);
  const fresh = await startAgain(scene.fresh);
  await expect.poll(() => offOn(mac), WAIT).toBe(true);
  await expect.poll(() => offOn(fresh), WAIT).toBe(true);
}, 60_000);

it("the Admin's lost phone leaves the other person's Sharing off", async () => {
  const scene = await lostPhone({
    async beforeLost(ada) {
      await setSharing(ada, { person: await bensKey(ada), isOn: false });
      return undefined;
    },
  });
  await expect.poll(() => offOn(scene.ben), WAIT).toBe(true);
  // Nobody leads that album any more, so nobody changes it there, as with a role. The new phone's own album starts with it on.
  const { id: folderId } = await folderOn(scene.fresh);
  const { driveKey: memberKey = "" } = await folderOn(scene.ben);
  const change = { folderId, memberKey, isOn: true };
  expect((await scene.fresh.store.setSharing(change))[0]?.code).toBe(PhotoError.NOT_CREATOR);
  const { shareKey } = await albumOfNewPhone(scene);
  const again = (await albumsOn(scene.ben)).find((album) => album.shareKey === shareKey);
  expect(again?.role).toBe("member");
  expect(again?.isSharingOff).toBeUndefined();
}, 60_000);
