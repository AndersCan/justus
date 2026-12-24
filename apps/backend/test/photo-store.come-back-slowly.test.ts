/** Somebody comes back into an album while other news about it is still on its way to their phone. */
import { expect, it } from "vite-plus/test";
import { DRIVE_PATH_REMOVED } from "../src/albums/removed-people.ts";
import { DRIVE_PATH_MEMBERS } from "../src/membership/join.ts";
import {
  acceptAsk,
  askThroughNewLink,
  changeSaved,
  doraWithAPhoto,
  eveAccepted,
  expectInAlbum,
  expectRemoved,
  fileOn,
  fromOldVersion,
  type Phone,
  photosOn,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

/** A gate that every copy waits at, and how many came to it. */
function copyGate() {
  const paths: string[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  function beforeCopy(path: string): Promise<void> {
    paths.push(path);
    return promise;
  }
  return { paths, open: resolve, beforeCopy };
}

async function drivesOn(who: Phone) {
  return (await who.store.folders()).folders.map((one) => one.driveKey);
}

/** Any change on the Admin's drive makes the other phones look at the lists again. */
async function addPhoto(admin: Phone, options: { albumId: string; name: string }): Promise<void> {
  const { albumId, name } = options;
  const [error] = await admin.store.addBytes(name, Buffer.from(name), albumId);
  expect(error).toBeNull();
}

/**
 * Ada removed Dora while Dora's phone was off, and turned off every link. `old`: the lists from before that.
 * With `isStranger`, Ada's phone could not tell who it removed.
 */
async function doraRemovedWhileOff(options: { isStranger: boolean }) {
  const { isStranger } = options;
  const { ada, dora, id, shareKey, doraKey } = await doraWithAPhoto();
  await Promise.all([ada, dora].map(turnOff));
  const members = fileOn(ada, { drive: shareKey, path: DRIVE_PATH_MEMBERS });
  if (isStranger) changeSaved(ada.deps, fromOldVersion);
  const adaAgain = await turnOn(ada, { devices: true, hidden: isStranger ? doraKey : undefined });
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  expect((await adaAgain.store.turnOffInvite(id))[0]).toBeNull();
  return { ada: adaAgain, dora, id, old: new Map([[DRIVE_PATH_MEMBERS, members]]) };
}

it("the list of removed people that arrives while the photos are copied does not end the return", async () => {
  const { ada, dora, id, old } = await doraRemovedWhileOff({ isStranger: true });
  const gate = copyGate();
  const unread = new Set([DRIVE_PATH_REMOVED]);
  const { beforeCopy } = gate;
  const reach = { devices: true, old, unread, isWithoutNotes: true, beforeCopy };
  const doraAgain = await turnOn(dora, reach);
  await askThroughNewLink(doraAgain, { admin: ada, albumId: id });
  const newKey = await acceptAsk(ada, { albumId: id });
  const asks = async () => (await doraAgain.store.folders()).asks.length;
  await expect.poll(asks, { timeout: 8_000 }).toBe(0);

  old.clear();
  await addPhoto(ada, { albumId: id, name: "a.jpg" });
  await expect.poll(() => gate.paths.length, { timeout: 8_000 }).toBeGreaterThan(0);
  unread.clear();
  await addPhoto(ada, { albumId: id, name: "b.jpg" });
  await expectRemoved(doraAgain);

  gate.open();
  await expect.poll(() => drivesOn(doraAgain), { timeout: 10_000 }).toEqual([newKey]);
  await expectInAlbum(doraAgain);
  const photos = ["a.jpg", "b.jpg", "dora.jpg"];
  await expect.poll(() => photosOn(ada), { timeout: 8_000 }).toEqual(photos);
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
}, 60_000);

it("somebody removed again while their photos are copied stays removed, and can ask again", async () => {
  const { ada, dora, id } = await doraRemovedWhileOff({ isStranger: false });
  const gate = copyGate();
  const doraAgain = await turnOn(dora, { devices: true, beforeCopy: gate.beforeCopy });
  await expectRemoved(doraAgain);
  await askThroughNewLink(doraAgain, { admin: ada, albumId: id });
  const newKey = await acceptAsk(ada, { albumId: id });
  await expect.poll(() => gate.paths.length, { timeout: 8_000 }).toBeGreaterThan(0);
  expect((await ada.store.removeMember(id, newKey))[0]).toBeNull();
  const saysOut = () =>
    Object.values(savedAlbum(doraAgain.deps).notes ?? {}).map((one) => one.state);
  await expect.poll(saysOut, { timeout: 8_000 }).toContain("out");

  gate.open();
  // The accept from before the new Remove is over, so its ask goes.
  const asks = async () => (await doraAgain.store.folders()).asks.length;
  await expect.poll(asks, { timeout: 8_000 }).toBe(0);
  await expectRemoved(doraAgain);

  await askThroughNewLink(doraAgain, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(doraAgain);
  await expect.poll(() => photosOn(ada), { timeout: 8_000 }).toEqual(["dora.jpg"]);
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
}, 60_000);

it("somebody who opens a second link before the new lists arrive comes back with the drive the lists name", async () => {
  const { ada, dora, id, old } = await doraRemovedWhileOff({ isStranger: false });
  const unread = new Set([DRIVE_PATH_REMOVED]);
  const doraAgain = await turnOn(dora, { devices: true, old, unread, isWithoutNotes: true });
  const codeOnDora = () => savedAlbum(doraAgain.deps).invite?.code;
  const codeOnAda = () => savedAlbum(ada.deps).invite?.code;
  await askThroughNewLink(doraAgain, { admin: ada, albumId: id });
  const newKey = await acceptAsk(ada, { albumId: id });
  await expect.poll(codeOnDora, { timeout: 8_000 }).toBe(codeOnAda());
  expect((await ada.store.turnOffInvite(id))[0]).toBeNull();
  await askThroughNewLink(doraAgain, { admin: ada, albumId: id });
  await expect.poll(codeOnDora, { timeout: 8_000 }).toBe(codeOnAda());

  await turnOff(doraAgain);
  const doraLast = await turnOn(doraAgain, { devices: true });
  await expect.poll(() => drivesOn(doraLast), { timeout: 10_000 }).toEqual([newKey]);
  await expectInAlbum(doraLast);
  await Promise.all([ada.store.close(), doraLast.store.close()]);
}, 60_000);

it("the Remove of somebody known leaves somebody else in whose drive nobody has named yet", async () => {
  const { ada, eve, id, doraKey, doraId, eveKey, eveId } = await eveAccepted();
  changeSaved(ada.deps, (album) => ({ ...fromOldVersion(album), holders: { [doraKey]: doraId } }));
  const adaAgain = await turnOn(ada, { devices: true, hidden: eveKey });
  const eveAgain = await turnOn(eve, { devices: true });
  await expectInAlbum(eveAgain);
  // Eve has joined, so her ask no longer says which drive is hers.
  const eveOnAda = () => savedAlbum(adaAgain.deps).notes?.[eveId]?.state;
  await expect.poll(eveOnAda, { timeout: 8_000 }).toBe("in");
  await turnOff(eveAgain);

  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  expect(eveOnAda()).toBe("in");
  expect(savedAlbum(adaAgain.deps).standings?.[eveId]?.name).toBe("inAlbum");
  await adaAgain.store.close();
}, 40_000);

it("the lists of the Remove that arrive after somebody came back do not keep them out", async () => {
  const { ada, dora, id, shareKey, doraKey } = await doraWithAPhoto();
  await turnOff(dora);
  const members = fileOn(ada, { drive: shareKey, path: DRIVE_PATH_MEMBERS });
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  const membersOfRemove = fileOn(ada, { drive: shareKey, path: DRIVE_PATH_MEMBERS });
  const removed = fileOn(ada, { drive: shareKey, path: DRIVE_PATH_REMOVED });
  const old = new Map([[DRIVE_PATH_MEMBERS, members]]);
  const unread = new Set([DRIVE_PATH_REMOVED]);
  const doraAgain = await turnOn(dora, { devices: true, old, unread });
  await expectRemoved(doraAgain);
  // The link is still the one she came in with, so she asks with the drive she had.
  await askThroughNewLink(doraAgain, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(doraAgain);

  old.set(DRIVE_PATH_MEMBERS, membersOfRemove).set(DRIVE_PATH_REMOVED, removed);
  unread.clear();
  await addPhoto(ada, { albumId: id, name: "first.jpg" });
  await expectRemoved(doraAgain);
  old.clear();
  await addPhoto(ada, { albumId: id, name: "second.jpg" });

  await expectInAlbum(doraAgain);
  await Promise.all([ada, doraAgain].map((each) => each.store.close()));
}, 60_000);
