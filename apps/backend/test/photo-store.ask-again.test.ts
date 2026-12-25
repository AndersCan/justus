/** Somebody has to be able to come (back) in after a Remove: their own, or one of somebody else. */
import { join } from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { DRIVE_PATH_REMOVED } from "../src/albums/removed-people.ts";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_REQUESTS } from "../src/membership/join.ts";
import { PhotoError } from "../src/photo-error.ts";
import { type FakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import {
  acceptAsk,
  askThroughNewLink,
  changeSaved,
  doraInAdasAlbum,
  doraWithAPhoto,
  eveAccepted,
  expectInAlbum,
  expectRemoved,
  fileOn,
  fromOldVersion,
  type Phone,
  phone,
  photosOn,
  type Reach,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const DAY_MS = 86_400_000;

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
  const { ada, dora, id, doraKey } = await doraWithAPhoto();
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  await expect.poll(() => photosOn(ada), { timeout: 5_000 }).toEqual([]);
  expect((await ada.store.turnOffInvite(id))[0]).toBeNull();
  return { ada, dora, id };
}

it("somebody removed comes back through a link made after every older link was turned off, with their photos", async () => {
  const { ada, dora, id } = await doraRemovedWithAPhoto();
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(dora);
  await expect.poll(() => photosOn(ada), { timeout: 8_000 }).toEqual(["dora.jpg"]);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 40_000);

it("their photos come along too when the app is killed while they come back", async () => {
  const { ada, dora, id } = await doraRemovedWithAPhoto();
  await turnOff(dora);
  const stuck: string[] = [];
  const doraStuck = await turnOn(dora, {
    devices: true,
    beforeCopy: (path) => {
      stuck.push(path);
      return new Promise(() => {});
    },
  });
  await askThroughNewLink(doraStuck, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expect.poll(() => stuck, { timeout: 8_000 }).toHaveLength(1);

  await turnOff(doraStuck);
  const doraAgain = await turnOn(doraStuck, { devices: true });
  await expectInAlbum(doraAgain);
  await expect.poll(() => photosOn(ada), { timeout: 8_000 }).toEqual(["dora.jpg"]);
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
  const { ada, dora, id } = await doraRemovedWithAPhoto();
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  const viewerKey = await acceptAsk(ada, { albumId: id, role: "reader" });
  await expectInAlbum(dora);
  expect((await ada.store.removeMember(id, viewerKey))[0]).toBeNull();
  await expectRemoved(dora);
  expect((await ada.store.turnOffInvite(id))[0]).toBeNull();

  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(dora);
  await expect.poll(() => photosOn(ada), { timeout: 8_000 }).toEqual(["dora.jpg"]);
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

/** Edits the asks in one phone's saved file, while the phone is off. Returns the code of the first. */
function editSavedAsks(deps: FakeStoreDeps, change: Record<string, unknown>): string {
  const file = join(deps.storageDir, "justus.json");
  const saved = JSON.parse(String(deps.fs.readFileSync(file, "utf8")));
  for (const ask of saved.asks) Object.assign(ask, change);
  deps.fs.writeFileSync(file, JSON.stringify(saved));
  return String(saved.asks[0]?.code);
}

/** The statuses of the asks in one phone's saved file: the store itself shows an accepted ask as waiting. */
function savedAskStatuses(asker: Phone): string[] {
  const { deps } = asker;
  const file = join(deps.storageDir, "justus.json");
  const saved: { asks?: { status: string }[] } = JSON.parse(
    String(deps.fs.readFileSync(file, "utf8")),
  );
  return (saved.asks ?? []).map((ask) => ask.status);
}

/** What an accept names: here an album whose keys nobody serves. */
const UNREADABLE = { shareKey: "ab".repeat(32), keyring: "cd".repeat(32) };

/** Eve's ask is accepted, but the album's key cannot be read: the join fails when her phone starts. */
async function acceptedAskThatFailedToJoin(change: Record<string, unknown>) {
  const { ada, eve, id } = await eveAccepted();
  const code = editSavedAsks(eve.deps, { status: "accepted", ...change });
  const eveAgain = await turnOn(eve, { devices: true });
  return { ada, id, code, eveAgain };
}

it("an accepted ask whose join failed can be cancelled, and it stays gone after the app reopens", async () => {
  const { code, eveAgain } = await acceptedAskThatFailedToJoin(UNREADABLE);
  expect(savedAskStatuses(eveAgain)).toEqual(["accepted"]);
  expect((await eveAgain.store.cancelAsk(code))[1]).toEqual({ ok: true });
  expect((await eveAgain.store.folders()).asks).toEqual([]);

  await turnOff(eveAgain);
  const eveLast = await turnOn(eveAgain, { devices: true });
  expect(savedAskStatuses(eveLast)).toEqual([]);
  await eveLast.store.close();
}, 40_000);

it("after a cancelled accept that failed to join, an ask through another link opens the album", async () => {
  const { ada, id, code, eveAgain } = await acceptedAskThatFailedToJoin(UNREADABLE);
  expect((await eveAgain.store.cancelAsk(code))[1]).toEqual({ ok: true });
  const adaAgain = await turnOn(ada, { devices: true });
  // Only a link that was turned off is followed by one with another code.
  expect((await adaAgain.store.turnOffInvite(id))[0]).toBeNull();
  await askThroughNewLink(eveAgain, { admin: adaAgain, albumId: id });
  // Ada let her in before: she is not asked a second time.
  await expectInAlbum(eveAgain);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 40_000);

it("a request cancelled while its album is opening brings no album, and a new link still does", async () => {
  const { ada, eve, id } = await eveAccepted();
  const adaAgain = await turnOn(ada, { devices: true });
  const opening = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const eveAgain = await turnOn(eve, {
    devices: true,
    beforeOwnOpen: async (namespace) => {
      if (!namespace?.startsWith("ask/")) return;
      held.resolve();
      await opening.promise;
    },
  });
  await held.promise;
  const code = (await eveAgain.store.folders()).asks[0]?.code ?? "";
  expect((await eveAgain.store.cancelAsk(code))[1]).toEqual({ ok: true });
  opening.resolve();
  // Long enough for the join to have added the album.
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  expect(savedAskStatuses(eveAgain)).toEqual([]);
  expect((await eveAgain.store.folders()).folders).toEqual([]);

  expect((await adaAgain.store.turnOffInvite(id))[0]).toBeNull();
  await askThroughNewLink(eveAgain, { admin: adaAgain, albumId: id });
  await expectInAlbum(eveAgain);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 60_000);

it("a request whose album was just added cannot be cancelled any more, and the album stays", async () => {
  const { ada, eve } = await eveAccepted();
  const adaAgain = await turnOn(ada, { devices: true });
  const reading = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const eveAgain = await turnOn(eve, {
    devices: true,
    // The join has saved the album and still reads who is in it.
    beforeRead: async (path) => {
      if (path !== DRIVE_PATH_MEMBERS || !savedAlbum(eve.deps)) return;
      held.resolve();
      await reading.promise;
    },
  });
  await held.promise;
  const code = (await eveAgain.store.folders()).asks[0]?.code ?? "";
  expect(code).not.toBe("");
  expect((await eveAgain.store.cancelAsk(code))[0]?.code).toBe(PhotoError.NOT_FOUND);
  reading.resolve();
  await expectInAlbum(eveAgain);
  await expect.poll(() => savedAskStatuses(eveAgain)).toEqual([]);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 40_000);

it("an accepted ask that follows an album move is not cancelled, and stays after the app reopens", async () => {
  const { eve } = await eveAccepted();
  const code = editSavedAsks(eve.deps, {
    status: "accepted",
    ...UNREADABLE,
    replaces: "not-a-local-album",
    replacedKey: "ef".repeat(32),
  });
  const eveAgain = await turnOn(eve, { devices: true });
  await new Promise((resolve) => setTimeout(resolve, 500));
  const [refused] = await eveAgain.store.cancelAsk(code);
  expect(refused?.message).toBe(`No open request for ${code}`);

  await turnOff(eveAgain);
  const eveLast = await turnOn(eveAgain, { devices: true });
  expect(savedAskStatuses(eveLast)).toEqual(["accepted"]);
  await eveLast.store.close();
}, 40_000);

/** Dora was removed, an old version of the Admin's app moved the album since, and her request to come back is accepted. Its key cannot be read. */
async function doraComingBack() {
  const { ada, dora, id, doraKey } = await doraInAdasAlbum();
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  const kept = savedAlbum(dora.deps).id;
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await turnOff(dora);
  const code = editSavedAsks(dora.deps, { ...UNREADABLE, status: "accepted", replaces: kept });
  return { ada, dora, id, code };
}

it("somebody removed can cancel a request to come back that failed to join, keeps the old album, and gets in later", async () => {
  const { ada, dora, id, code } = await doraComingBack();
  const doraAgain = await turnOn(dora, { devices: true });
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect((await doraAgain.store.folders()).asks.map((ask) => ask.code)).toEqual([code]);

  expect((await doraAgain.store.cancelAsk(code))[1]).toEqual({ ok: true });
  expect(savedAskStatuses(doraAgain)).toEqual([]);
  await expectRemoved(doraAgain);

  await askThroughNewLink(doraAgain, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(doraAgain);
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
}, 60_000);

it("a move that v0.6.0 saved without the album's key before it is not listed, and not cancelled", async () => {
  const { ada, dora } = await doraInAdasAlbum();
  await turnOff(dora);
  const code = "12".repeat(32);
  const file = join(dora.deps.storageDir, "justus.json");
  const saved = JSON.parse(String(dora.deps.fs.readFileSync(file, "utf8")));
  saved.asks = [
    {
      ...UNREADABLE,
      code,
      owner: ada.store.identity(),
      askedAt: 1,
      status: "accepted",
      replaces: savedAlbum(dora.deps).id,
    },
  ];
  dora.deps.fs.writeFileSync(file, JSON.stringify(saved));

  const doraAgain = await turnOn(dora, { devices: true });
  expect((await doraAgain.store.folders()).asks).toEqual([]);
  expect((await doraAgain.store.cancelAsk(code))[0]?.code).toBe(PhotoError.NOT_FOUND);
  expect(savedAskStatuses(doraAgain)).toEqual(["accepted"]);
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
}, 40_000);

it("a request to come back cannot be cancelled any more while its album takes the old one's place", async () => {
  const { hub, ada, dora, id, shareKey, doraKey } = await doraInAdasAlbum();
  const eve = phone(hub, "Eve");
  await eve.store.ready();
  const eveKey = await joinAsMember(ada.store, id, eve.store, shareKey);
  await expect.poll(async () => (await dora.store.status()).members.length).toBe(3);
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  const kept = savedAlbum(dora.deps).id;
  // Stands for the album after a move by an old version: other drives, the same Admin.
  const [failed, moved] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id: movedId, shareKey: movedKey, invite } = moved.folder;
  const code = invite?.code ?? "";
  await dora.store.ask({ code, owner: ada.store.identity() ?? "" });
  await expect.poll(async () => (await ada.store.requests()).requests.length).toBe(1);
  await turnOff(dora);
  editSavedAsks(dora.deps, { replaces: kept });
  await acceptAsk(ada, { albumId: movedId });

  const held = Promise.withResolvers<void>();
  const swap = Promise.withResolvers<void>();
  let isJoining = false;
  const doraAgain = await turnOn(dora, {
    devices: true,
    beforeOwnOpen: (namespace) => {
      isJoining ||= namespace === `ask/${code}`;
      return Promise.resolve();
    },
    beforeRelease: async (key) => {
      if (!isJoining || key !== eveKey) return;
      held.resolve();
      await swap.promise;
    },
  });
  await held.promise;
  expect((await doraAgain.store.cancelAsk(code))[0]?.code).toBe(PhotoError.NOT_FOUND);
  swap.resolve();
  await expectInAlbum(doraAgain);
  const { folders, asks } = await doraAgain.store.folders();
  expect(folders.map((album) => [album.id, album.shareKey])).toEqual([[kept, movedKey]]);
  await expect.poll(() => savedAskStatuses(doraAgain)).toEqual([]);
  expect(asks).toEqual([]);
  await Promise.all([ada, doraAgain, eve].map(({ store }) => store.close()));
}, 60_000);
