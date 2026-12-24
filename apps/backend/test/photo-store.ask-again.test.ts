/** Somebody has to be able to come (back) in after a Remove: their own, or one of somebody else. */
import { join } from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { DRIVE_PATH_REMOVED } from "../src/albums/removed-people.ts";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_REQUESTS } from "../src/membership/join.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import {
  acceptAsk,
  askThroughNewLink,
  changeSaved,
  doraInAdasAlbum,
  eveAccepted,
  fileOn,
  fromOldVersion,
  phone,
  type Phone,
  type Reach,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const DAY_MS = 86_400_000;

/** The album is open on the phone, and nothing says that they were removed. */
async function expectInAlbum(who: Phone): Promise<void> {
  const albums = async () => (await who.store.folders()).folders.map((one) => one.notice?.kind);
  await expect.poll(albums, { timeout: 10_000 }).toEqual([undefined]);
}

async function expectRemoved(who: Phone): Promise<void> {
  const notice = async () => (await who.store.folders()).folders[0]?.notice?.kind;
  await expect.poll(notice, { timeout: 8_000 }).toBe("removed");
}

it("a Remove leaves the accept v0.6.0 gave somebody else whose phone is off", async () => {
  const { ada, eve, id, doraKey, doraId } = await eveAccepted();
  changeSaved(ada.deps, (album) => ({ ...fromOldVersion(album), holders: { [doraKey]: doraId } }));
  const reach = { devices: false };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  reach.devices = true;
  const eveAgain = await turnOn(eve, reach);
  await expectInAlbum(eveAgain);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 40_000);

it("somebody whose accept ended with the Remove of a stranger asks again and gets in", async () => {
  const { ada, eve, id, doraKey } = await eveAccepted();
  changeSaved(ada.deps, fromOldVersion);
  const reach = { devices: false, unread: new Set([DRIVE_PATH_REQUESTS]) };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  expect(savedAlbum(adaAgain.deps).answers).toEqual({});
  reach.unread.clear();

  const eveAgain = await turnOn(eve, { devices: true });
  await askThroughNewLink(eveAgain, { admin: adaAgain, albumId: id });
  await acceptAsk(adaAgain, { albumId: id });
  reach.devices = true;
  await turnOff(eveAgain);
  const eveLast = await turnOn(eveAgain, { devices: true });
  await expectInAlbum(eveLast);
  expect((await adaAgain.store.status()).members).toHaveLength(2);
  await Promise.all([adaAgain.store.close(), eveLast.store.close()]);
}, 40_000);

it("a No to somebody who asks with a drive nobody is known to hold takes nobody off", async () => {
  const { ada, eve, id, doraKey } = await eveAccepted();
  changeSaved(ada.deps, fromOldVersion);
  const reach = { devices: false, unread: new Set([DRIVE_PATH_REQUESTS]) };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  reach.unread.clear();
  const eveAgain = await turnOn(eve, { devices: true });
  await askThroughNewLink(eveAgain, { admin: adaAgain, albumId: id });
  async function asks() {
    return (await adaAgain.store.requests()).requests;
  }
  await expect.poll(async () => (await asks()).length, { timeout: 8_000 }).toBe(1);
  const [request] = await asks();
  const shown = { askedBy: request?.requesterIdentity };
  const key = request?.requesterKey ?? "";

  expect((await adaAgain.store.respond(id, key, false, "member", shown))[0]).toBeNull();
  expect(await asks()).toEqual([]);
  // Still on the lists: only who is there can be removed.
  expect((await adaAgain.store.removeMember(id, key))[0]).toBeNull();
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 40_000);

it("a link made after the Admin's clock was put right brings somebody back who was removed while it ran ahead", async () => {
  const { ada, dora, id, doraKey } = await doraInAdasAlbum();
  const realNow = Date.now.bind(Date);
  const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + 30 * DAY_MS);
  try {
    expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  } finally {
    clock.mockRestore();
  }
  await expectRemoved(dora);

  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(dora);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 40_000);

/** Dora added `dora.jpg`, was removed, and every link Ada had made is turned off. */
async function doraRemovedWithAPhoto() {
  const { ada, dora, id, doraKey } = await doraInAdasAlbum();
  const file = join(dora.deps.cacheDir, "dora.jpg");
  dora.deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  const albumOnDora = (await dora.store.folders()).folders[0]?.id;
  expect((await dora.store.add(file, "dora.jpg", albumOnDora))[0]).toBeNull();
  async function photosOnAda(): Promise<string[]> {
    return (await ada.store.list({ all: true })).map(({ name }) => name);
  }
  await expect.poll(photosOnAda, { timeout: 5_000 }).toEqual(["dora.jpg"]);
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  await expect.poll(photosOnAda, { timeout: 5_000 }).toEqual([]);
  expect((await ada.store.turnOffInvite(id))[0]).toBeNull();
  return { ada, dora, id, photosOnAda };
}

it("somebody removed comes back through a link made after every older link was turned off, with their photos", async () => {
  const { ada, dora, id, photosOnAda } = await doraRemovedWithAPhoto();
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(dora);
  await expect.poll(photosOnAda, { timeout: 8_000 }).toEqual(["dora.jpg"]);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 40_000);

it("their photos come along too when the app is killed while they come back", async () => {
  const { ada, dora, id, photosOnAda } = await doraRemovedWithAPhoto();
  await turnOff(dora);
  const stuck: string[] = [];
  const doraStuck = await turnOn(dora, {
    devices: true,
    onStuckCopy: (path) => stuck.push(path),
  });
  await askThroughNewLink(doraStuck, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expect.poll(() => stuck, { timeout: 8_000 }).toHaveLength(1);

  await turnOff(doraStuck);
  const doraAgain = await turnOn(doraStuck, { devices: true });
  await expectInAlbum(doraAgain);
  await expect.poll(photosOnAda, { timeout: 8_000 }).toEqual(["dora.jpg"]);
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
}, 40_000);

it.each([
  { when: "while the app is open", isRestarted: false },
  { when: "while the app is closed", isRestarted: true },
])(
  "somebody removed while they were off, and let in again, comes back when the new lists arrive $when",
  async ({ isRestarted }) => {
    const { ada, dora, id, shareKey, doraKey } = await doraInAdasAlbum();
    await turnOff(dora);
    const members = fileOn(ada, { drive: shareKey, path: DRIVE_PATH_MEMBERS });
    expect(members).toContain(doraKey);
    const old = new Map([[DRIVE_PATH_MEMBERS, members]]);
    expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
    expect((await ada.store.turnOffInvite(id))[0]).toBeNull();
    const unread = new Set([DRIVE_PATH_REMOVED]);
    const doraAgain = await turnOn(dora, { devices: true, old, unread, isWithoutNotes: true });
    await askThroughNewLink(doraAgain, { admin: ada, albumId: id });
    const newKey = await acceptAsk(ada, { albumId: id });
    await new Promise((resolve) => setTimeout(resolve, 1_000));

    if (isRestarted) await turnOff(doraAgain);
    unread.clear();
    old.clear();
    const doraLast = isRestarted ? await turnOn(doraAgain, { devices: true }) : doraAgain;
    if (!isRestarted) {
      // Any change on the Admin's drive makes the phone look again.
      expect((await ada.store.addBytes("a.jpg", new Uint8Array([1, 2, 3]), id))[0]).toBeNull();
    }
    const driveKeys = async () =>
      (await doraLast.store.folders()).folders.map((one) => one.driveKey);
    await expect.poll(driveKeys, { timeout: 10_000 }).toEqual([newKey]);
    await expectInAlbum(doraLast);
    await Promise.all([ada.store.close(), doraLast.store.close()]);
  },
  40_000,
);

it("somebody removed before anybody knew who they are stays in after they were let in again", async () => {
  const { hub, ada, dora, id, shareKey, doraKey, doraId } = await doraInAdasAlbum();
  const cyrus = phone(hub, "Cyrus");
  await cyrus.store.ready();
  await joinAsMember(ada.store, id, cyrus.store, shareKey);
  await expect
    .poll(() => savedAlbum(cyrus.deps).holders?.[doraKey], { timeout: 8_000 })
    .toBe(doraId);
  await Promise.all([ada, dora, cyrus].map(turnOff));
  for (const each of [dora, cyrus]) changeSaved(each.deps, fromOldVersion);
  // After a Remove on v0.6.0 people ask with another drive than the one they had.
  changeSaved(ada.deps, (album) => ({
    ...fromOldVersion(album),
    invite: { ...album.invite, code: "c7".repeat(32) },
  }));

  const reach: Reach = { devices: true, hidden: doraKey };
  const adaAgain = await turnOn(ada, reach);
  const cyrusAgain = await turnOn(cyrus, { devices: true });
  const cyrusSays = () => savedAlbum(cyrusAgain.deps).standings?.[doraId]?.name;
  await expect.poll(cyrusSays, { timeout: 8_000 }).toBe("inAlbum");
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  await expect.poll(cyrusSays, { timeout: 8_000 }).toBe("removed");

  const doraAgain = await turnOn(dora, { devices: true });
  await askThroughNewLink(doraAgain, { admin: adaAgain, albumId: id });
  expect(await acceptAsk(adaAgain, { albumId: id })).not.toBe(doraKey);
  await expectInAlbum(doraAgain);
  await expect.poll(cyrusSays, { timeout: 8_000 }).toBe("inAlbum");

  // Now the drive she was removed with says whose it was.
  await turnOff(adaAgain);
  const adaLast = await turnOn(adaAgain, { devices: true });
  const unknown = () => savedAlbum(adaLast.deps).unknownRemovals ?? {};
  await expect.poll(() => Object.keys(unknown()), { timeout: 8_000 }).toEqual([]);
  // Longer than the phone waits before it reads its own changed lists.
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const { removals = {}, standings } = savedAlbum(adaLast.deps);
  expect(Object.keys(removals)).toEqual([]);
  expect(standings?.[doraId]?.name).toBe("inAlbum");
  expect(cyrusSays()).toBe("inAlbum");
  await expectInAlbum(doraAgain);
  await Promise.all([adaLast, doraAgain, cyrusAgain].map(({ store }) => store.close()));
}, 60_000);

it("photos come along when somebody is let in as a Viewer first, removed again, and let in as a Collaborator", async () => {
  const { ada, dora, id, photosOnAda } = await doraRemovedWithAPhoto();
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  const viewerKey = await acceptAsk(ada, { albumId: id, role: "reader" });
  await expectInAlbum(dora);
  expect((await ada.store.removeMember(id, viewerKey))[0]).toBeNull();
  await expectRemoved(dora);
  expect((await ada.store.turnOffInvite(id))[0]).toBeNull();

  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(dora);
  await expect.poll(photosOnAda, { timeout: 8_000 }).toEqual(["dora.jpg"]);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 40_000);

it("somebody in the album who opens a newer link keeps no request for it, and can ask to come back later", async () => {
  const { ada, dora, id, doraKey } = await doraInAdasAlbum();
  expect((await ada.store.turnOffInvite(id))[0]).toBeNull();
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  const asks = async () => (await dora.store.folders()).asks;
  await expect.poll(asks, { timeout: 8_000 }).toEqual([]);

  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(dora);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 40_000);
