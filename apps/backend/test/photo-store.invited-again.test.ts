/** Somebody removed from an album is invited to it again while the old copy is still on their phone. */
import { join } from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { DRIVE_PATH_REMOVED } from "../src/albums/removed-people.ts";
import {
  acceptAsk,
  doraWithAPhoto,
  expectInAlbum,
  expectRemoved,
  type Phone,
  photosOn,
  type Reach,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";
import { connectionsWith } from "./help-messages.ts";

const PATIENT = { timeout: 10_000 };

async function cards({ store }: Phone): Promise<string[]> {
  return (await store.folders()).offers.map(({ albumName }) => albumName);
}

/** How many invites the phone keeps, shown or not. */
function savedOffers({ deps }: Phone): number {
  const text = String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
  return JSON.parse(text).offers.length;
}

interface InviteOptions {
  albumId: string;
  /** The identity of who is invited. */
  to: string;
}

async function invite(admin: Phone, options: InviteOptions): Promise<void> {
  admin.deps.offerReachMs = 100;
  const { albumId, to } = options;
  const [error] = await admin.store.offerAlbum(albumId, to, "member");
  expect(error).toBeNull();
}

/** Dora says yes to the only card on her phone. */
async function acceptCard(dora: Phone): Promise<void> {
  const [card] = (await dora.store.folders()).offers;
  const [error] = await dora.store.joinOffer(card?.code ?? "", card?.owner ?? "");
  expect(error).toBeNull();
}

/** One album, no card or ask left, and her own photo shows on both phones. */
async function expectBackOnce(options: { ada: Phone; dora: Phone }): Promise<void> {
  const { ada, dora } = options;
  await expectInAlbum(dora);
  await expect.poll(() => photosOn(ada), PATIENT).toEqual(["dora.jpg"]);
  await expect.poll(() => photosOn(dora), PATIENT).toEqual(["dora.jpg"]);
  const { folders, archived, asks, offers } = await dora.store.folders();
  expect({ folders: folders.length, archived, asks, offers }).toEqual({
    folders: 1,
    archived: [],
    asks: [],
    offers: [],
  });
  expect((await ada.store.status()).members).toHaveLength(2);
}

it("the card shows beside the old copy, and a yes brings the album back once with their photos", async () => {
  const { ada, dora, id, doraKey, doraId } = await doraWithAPhoto();
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  await invite(ada, { albumId: id, to: doraId });
  await expect.poll(() => cards(dora), PATIENT).toEqual(["Trip"]);

  await acceptCard(dora);
  await expectBackOnce({ ada, dora });
  await turnOff(dora);
  const doraAgain = await turnOn(dora, { devices: true });
  await expectBackOnce({ ada, dora: doraAgain });
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
}, 60_000);

it("somebody whose phone was off for the Remove and the invite gets the card", async () => {
  const { ada, dora, id, doraKey, doraId } = await doraWithAPhoto();
  await turnOff(dora);
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await invite(ada, { albumId: id, to: doraId });

  const doraAgain = await turnOn(dora, { devices: true });
  await expectRemoved(doraAgain);
  await expect.poll(() => cards(doraAgain), PATIENT).toEqual(["Trip"]);
  await acceptCard(doraAgain);
  await expectBackOnce({ ada, dora: doraAgain });
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
}, 60_000);

it("somebody who is deleting the old copy when the invite comes gets the card, and the album after their yes", async () => {
  const { ada, dora, id, doraKey, doraId } = await doraWithAPhoto();
  await turnOff(dora);
  const reach: Reach = { devices: true };
  const doraAgain = await turnOn(dora, reach);
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(doraAgain);
  expect((await ada.store.addBytes("ada.jpg", Buffer.from("ada"), id))[0]).toBeNull();
  await expect.poll(() => photosOn(ada), PATIENT).toEqual(["ada.jpg"]);
  const deleting = Promise.withResolvers<void>();
  reach.beforeRelease = () => deleting.promise;
  const copy = (await doraAgain.store.folders()).folders[0]?.id ?? "";
  const left = doraAgain.store.leaveAlbum(copy);
  await expect.poll(() => savedAlbum(doraAgain.deps).lifecycle, PATIENT).toBe("leaving");

  await invite(ada, { albumId: id, to: doraId });
  await expect.poll(() => cards(doraAgain), PATIENT).toEqual(["Trip"]);
  await acceptCard(doraAgain);
  await expect.poll(async () => (await ada.store.status()).members.length, PATIENT).toBe(2);
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  deleting.resolve();
  expect((await left)[0]).toBeNull();
  await expectInAlbum(doraAgain);
  await expect.poll(() => photosOn(doraAgain), PATIENT).toEqual(["ada.jpg", "dora.jpg"]);
  expect((await doraAgain.store.folders()).asks).toEqual([]);
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
}, 60_000);

it("an invite from an Admin they blocked shows only after the block ends", async () => {
  const { ada, dora, id, doraKey, doraId } = await doraWithAPhoto();
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  const blocked = new Set([ada.store.identity()]);
  dora.deps.isBlocked = (identity) => blocked.has(identity);
  dora.store.blocksChanged();
  await invite(ada, { albumId: id, to: doraId });
  await expect.poll(() => savedOffers(dora), PATIENT).toBe(1);
  expect(await cards(dora)).toEqual([]);

  blocked.clear();
  dora.store.blocksChanged();
  expect(await cards(dora)).toEqual(["Trip"]);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 60_000);

it("an invite to an album they are in is answered, and shows no card", async () => {
  const { ada, dora, id, doraId } = await doraWithAPhoto();
  const invited = await ada.store.offerAlbum(id, doraId, "member");
  expect(invited).toEqual([null, { ok: true }]);
  expect(savedOffers(dora)).toBe(0);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 60_000);

it("the card shows also when the invite is there before the word of the Remove", async () => {
  const { ada, dora, id, doraKey, doraId } = await doraWithAPhoto();
  await turnOff(dora);
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await invite(ada, { albumId: id, to: doraId });

  const invited = Promise.withResolvers<void>();
  const { network } = ada.deps;
  const sendAnswer = network.sendAnswer.bind(network);
  network.sendAnswer = (...args: Parameters<typeof sendAnswer>) => {
    if (args[1].kind === "offer") setTimeout(invited.resolve, 300);
    return sendAnswer(...args);
  };
  const unread = new Set([DRIVE_PATH_REMOVED]);
  const doraAgain = await turnOn(dora, { devices: true, unread, notesAfter: invited.promise });
  await expect.poll(() => cards(doraAgain), PATIENT).toEqual(["Trip"]);
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
}, 60_000);

/** Sends Dora the invite to the album she is in one time, and gives whether her phone answered it. */
async function isInviteAnswered(options: { ada: Phone; dora: Phone }): Promise<boolean> {
  const { ada, dora } = options;
  const code = savedAlbum(dora.deps).invite?.code ?? "";
  let isAnswered = false;
  const { network } = dora.deps;
  const sendAnswer = network.sendAnswer.bind(network);
  network.sendAnswer = (...args: Parameters<typeof sendAnswer>) => {
    if (args[1].kind === "offerSeen") isAnswered = true;
    return sendAnswer(...args);
  };
  for (const conn of connectionsWith(ada, dora.store.identity() ?? "")) {
    const offer = { kind: "offer", code, albumName: "Trip", ownerName: "Ada" } as const;
    ada.deps.network.sendAnswer(conn, offer);
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  network.sendAnswer = sendAnswer;
  return isAnswered;
}

it("an invite long after the first one waits for the word of a Remove again", async () => {
  const { ada, dora } = await doraWithAPhoto();
  expect(await isInviteAnswered({ ada, dora })).toBe(false);
  const realNow = Date.now;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + 60_000);
  expect(await isInviteAnswered({ ada, dora })).toBe(false);
  expect(await isInviteAnswered({ ada, dora })).toBe(true);
  clock.mockRestore();
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 60_000);

it("an invite from before a Remove does not count for the time after it", async () => {
  const { ada, dora, id, doraKey } = await doraWithAPhoto();
  const { code = "" } = savedAlbum(dora.deps).invite ?? {};
  expect(await isInviteAnswered({ ada, dora })).toBe(false);
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  await dora.store.ask({ code, owner: ada.store.identity() ?? "" });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(dora);
  expect(savedAlbum(dora.deps).invite?.code).toBe(code);
  expect(await isInviteAnswered({ ada, dora })).toBe(false);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 60_000);
