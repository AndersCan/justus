/** Real phones clear their copies of the photos of an Originals album, and no photo is lost. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import {
  addTo,
  findPhoto,
  type JoinOptions,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  type Phone,
  untilPhoto,
} from "./originals-album.ts";
import type { Photo } from "../../../packages/core/src/photos/types.ts";
import type {
  ClearResult,
  HolderMark,
  StorageReport,
} from "../../../packages/core/src/photos/originals.ts";
import { photoOf } from "./originals-files.ts";
import { eventually, openWithHeldKey } from "./real-peers.ts";

const NAME = "beach.jpg";
const BYTES = photoOf(500, 1);
const albums: OriginalsAlbum[] = [];

afterEach(async () => {
  await Promise.all(albums.splice(0).map(({ net }) => net.destroy()));
});

async function newAlbum(): Promise<OriginalsAlbum> {
  const album = await originalsAlbum();
  albums.push(album);
  return album;
}

async function isLoaded(phone: Phone, name = NAME): Promise<boolean> {
  const { url } = await untilPhoto(phone, { name, isReady: hasGridPicture });
  const { status, body } = await load(phone, url);
  return status === 200 && body.equals(BYTES);
}

function hasGridPicture(photo: Photo): boolean {
  return photo.thumbUrl !== undefined;
}

function isMarked(mark: HolderMark | undefined): (photo: Photo) => boolean {
  return (photo) => photo.mark === mark;
}

function isCleared({ originalState }: Photo): boolean {
  return originalState === "cleared";
}

async function clear(phone: Phone, ids?: string[]): Promise<ClearResult> {
  const { peer, folderId } = phone;
  const [failed, result] = await peer.store.clearSpace({ folderId, ...(ids ? { ids } : {}) });
  if (failed) throw failed;
  return result;
}

/** A photo that was sent to another phone in the last 10 seconds counts as in use. */
function untilNotInUse(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10_500));
}

/** Ada's photo, opened by the others, and Ada's phone knows that they have it. */
async function sharePhoto(ada: Phone, others: readonly Phone[]): Promise<string> {
  const { photo } = await addTo(ada, { name: NAME, bytes: BYTES });
  for (const phone of others) {
    expect(await isLoaded(phone)).toBe(true);
    await untilPhoto(phone, { name: NAME, isReady: ({ holders }) => holders?.here === true });
  }
  await untilPhoto(ada, {
    name: NAME,
    isReady: ({ holders }) =>
      holders?.kind === "inAlbum" && holders.others.length === others.length,
  });
  return photo.id;
}

const KEPT: ClearResult = {
  cleared: 0,
  freedBytes: 0,
  kept: [{ why: "nobodyConfirmed", count: 1 }],
};

const ROLES: { who: string; role: JoinOptions["role"] }[] = [
  { who: "a member", role: "member" },
  { who: "a Viewer", role: "reader" },
];

it.each(ROLES)(
  "clears the adder's photo once $who has it, and fetches it again when it is opened",
  async ({ role }) => {
    const { ada, join: joinAlbum } = await newAlbum();
    const ben = await joinAlbum("Ben", { role });
    const id = await sharePhoto(ada, [ben]);
    await untilPhoto(ada, { name: NAME, isReady: isMarked("elsewhere") });
    await untilNotInUse();

    const result = await clear(ada);
    expect(result).toMatchObject({ cleared: 1, kept: [] });
    expect(result.freedBytes).toBeGreaterThanOrEqual(BYTES.length);
    const cleared = await untilPhoto(ada, { name: NAME, isReady: isCleared });
    expect(cleared).toMatchObject({ id, holders: { here: false } });
    expect(cleared.mark).toBeUndefined();
    await untilPhoto(ben, { name: NAME, isReady: isMarked("onlyHere") });
    expect(await clear(ben)).toMatchObject({ cleared: 0 });

    expect(await isLoaded(ada)).toBe(true);
    await untilPhoto(ada, { name: NAME, isReady: isMarked("elsewhere") });
    await untilPhoto(ben, { name: NAME, isReady: isMarked("elsewhere") });
  },
  90_000,
);

it("clears 25 photos at once when another phone has them all", async () => {
  const { ada, join: joinAlbum } = await newAlbum();
  const names = Array.from({ length: 25 }, (_, at) => `beach-${at}.jpg`);
  for (const [at, name] of names.entries()) {
    await addTo(ada, { name, bytes: photoOf(500, 10 + at) });
  }
  const ben = await joinAlbum("Ben");
  for (const name of names) {
    const { url } = await untilPhoto(ben, { name, isReady: hasGridPicture });
    expect((await load(ben, url)).status).toBe(200);
  }
  for (const name of names) await untilPhoto(ada, { name, isReady: isMarked("elsewhere") });
  await untilNotInUse();

  // Taking 25 notes back makes the index of Ada's drive late on Ben's phone.
  expect(await clear(ada)).toMatchObject({ cleared: 25, kept: [] });
  for (const name of names) await untilPhoto(ada, { name, isReady: isCleared });
  for (const name of names) await untilPhoto(ben, { name, isReady: isMarked("onlyHere") });
}, 120_000);

it("does not leave with the last copy before the person was told, also right after it said it has it", async () => {
  const { ada, join: joinAlbum } = await newAlbum();
  const ben = await joinAlbum("Ben", { role: "reader" });
  await sharePhoto(ada, [ben]);
  await untilPhoto(ben, { name: NAME, isReady: isMarked("elsewhere") });
  await untilNotInUse();

  expect(await clear(ada)).toMatchObject({ cleared: 1 });
  const { leaveAlbum } = ben.peer.store;
  expect(await leaveAlbum(ben.folderId)).toEqual([null, { ok: false, lastCopies: 1 }]);
  expect(await isLoaded(ada)).toBe(true);
  expect(await leaveAlbum(ben.folderId, { lastCopies: 1 })).toEqual([null, { ok: true }]);
}, 90_000);

it.each(["Ada", "Cleo"])(
  "does not leave with the last copy of a photo of %s right after the app was opened",
  async (adder) => {
    const { ada, join: joinAlbum, restart } = await newAlbum();
    const ben = await joinAlbum("Ben");
    const cleo = await joinAlbum("Cleo");
    const from = adder === "Ada" ? ada : cleo;
    await sharePhoto(from, [ben]);
    await untilPhoto(ben, { name: NAME, isReady: isMarked("elsewhere") });
    await untilNotInUse();
    expect(await clear(from)).toMatchObject({ cleared: 1 });
    await Promise.all([ada, ben, cleo].map(({ peer }) => peer.store.close()));

    // Nobody is on, and nothing listed the album yet.
    const again = await restart(ben);
    await again.peer.store.ready();
    const { leaveAlbum } = again.peer.store;
    expect(await leaveAlbum(again.folderId)).toEqual([null, { ok: false, lastCopies: 1 }]);
    expect(await leaveAlbum(again.folderId, { lastCopies: 1 })).toEqual([null, { ok: true }]);
  },
  90_000,
);

it("leaves without knowing about last copies only after the person was told", async () => {
  const { join: joinAlbum, restart } = await newAlbum();
  const ben = await joinAlbum("Ben");
  await ben.peer.store.close();
  writeFileSync(join(ben.peer.storageDir, "said-yes.json"), "damaged");

  const again = await restart(ben);
  await again.peer.store.ready();
  const { leaveAlbum } = again.peer.store;
  expect(await leaveAlbum(again.folderId, { lastCopies: 0 })).toEqual([
    null,
    { ok: false, isUnchecked: true },
  ]);
  expect(await leaveAlbum(again.folderId, { isUnchecked: true })).toEqual([null, { ok: true }]);
}, 60_000);

it("clears nothing when no other phone has the photo", async () => {
  const { ada, join: joinAlbum } = await newAlbum();
  const ben = await joinAlbum("Ben");
  const { photo } = await addTo(ada, { name: NAME, bytes: BYTES });
  await untilPhoto(ben, { name: NAME, isReady: hasGridPicture });

  await untilPhoto(ada, { name: NAME, isReady: isMarked("onlyHere") });
  expect(await clear(ada)).toEqual({ cleared: 0, freedBytes: 0, kept: [] });
  expect(await clear(ada, [photo.id])).toEqual(KEPT);
  await untilPhoto(ada, { name: NAME, isReady: isMarked("onlyHere") });
  expect(await isLoaded(ada)).toBe(true);
}, 90_000);

it("keeps a photo on one phone at least when both that have it clear at once", async () => {
  const { ada, join: joinAlbum } = await newAlbum();
  const ben = await joinAlbum("Ben");
  await sharePhoto(ada, [ben]);
  await untilPhoto(ben, { name: NAME, isReady: isMarked("elsewhere") });
  await untilNotInUse();

  const results = await Promise.all([clear(ada), clear(ben)]);
  expect(results.reduce((sum, { cleared }) => sum + cleared, 0)).toBeLessThan(2);
  const onAda = await untilPhoto(ada, { name: NAME });
  const onBen = await untilPhoto(ben, { name: NAME });
  expect(onAda.mark ?? onBen.mark).toBeDefined();
  expect(await isLoaded(ada)).toBe(true);
  expect(await isLoaded(ben)).toBe(true);
}, 90_000);

it("still has every photo for a new member after the others cleared it or left", async () => {
  const { ada, join: joinAlbum } = await newAlbum();
  const ben = await joinAlbum("Ben");
  const cleo = await joinAlbum("Cleo");
  await sharePhoto(ada, [ben, cleo]);
  await untilNotInUse();
  expect(await clear(ada)).toMatchObject({ cleared: 1 });
  const [failed] = await cleo.peer.store.leaveAlbum(cleo.folderId, { lastCopies: 1 });
  expect(failed).toBeNull();
  await untilPhoto(ben, { name: NAME, isReady: isMarked("onlyHere") });
  expect(await clear(ben)).toMatchObject({ cleared: 0 });

  const dan = await joinAlbum("Dan");
  expect(await isLoaded(dan)).toBe(true);
}, 120_000);

async function removeFrom(admin: Phone, name: string): Promise<void> {
  const { members = [] } = await admin.peer.store.status();
  const member = members.find((person: { name: string }) => person.name === name);
  const [failed] = await admin.peer.store.removeMember(admin.folderId, member?.key ?? "");
  expect(failed).toBeNull();
}

async function albumBytes(phone: Phone): Promise<number | undefined> {
  const [failed, report] = await phone.peer.store.storage();
  if (failed) throw failed;
  const { albums }: StorageReport = report;
  return albums.find(({ folderId }) => folderId === phone.folderId)?.bytes;
}

it("still counts what somebody who was removed had added, as it stays on the other phones", async () => {
  const { ada, join: joinAlbum } = await newAlbum();
  const ben = await joinAlbum("Ben");
  const cleo = await joinAlbum("Cleo");
  await addTo(ben, { name: NAME, bytes: BYTES });
  expect(await isLoaded(ada)).toBe(true);
  expect(await isLoaded(cleo)).toBe(true);
  const before = { ada: await albumBytes(ada), cleo: await albumBytes(cleo) };
  expect(before.ada).toBeGreaterThanOrEqual(BYTES.length);
  await removeFrom(ada, "Ben");

  for (const phone of [ada, cleo]) {
    await eventually(
      () => findPhoto(phone, NAME),
      (photo) => photo === undefined,
      `Ben's photo to leave ${phone.peer.name}'s phone`,
    );
  }
  expect({ ada: await albumBytes(ada), cleo: await albumBytes(cleo) }).toEqual(before);
}, 90_000);

it("does not count the copy of somebody who was removed", async () => {
  const { ada, join: joinAlbum } = await newAlbum();
  const ben = await joinAlbum("Ben");
  const id = await sharePhoto(ada, [ben]);
  await removeFrom(ada, "Ben");

  expect(await clear(ada, [id])).toEqual(KEPT);
  await untilPhoto(ada, { name: NAME, isReady: isMarked("onlyHere") });
  expect(await isLoaded(ada)).toBe(true);
}, 90_000);

it("keeps a photo its adder cleared in the album when somebody else is removed", async () => {
  const { ada, join: joinAlbum } = await newAlbum();
  const ben = await joinAlbum("Ben");
  const cleo = await joinAlbum("Cleo");
  await sharePhoto(ada, [ben, cleo]);
  await untilNotInUse();
  expect(await clear(ada)).toMatchObject({ cleared: 1 });
  await removeFrom(ada, "Cleo");

  await untilPhoto(ada, { name: NAME, isReady: isCleared });
  await cleo.peer.stop();
  const dan = await joinAlbum("Dan");
  expect(await isLoaded(dan)).toBe(true);
  expect(await isLoaded(ada)).toBe(true);
}, 120_000);

function clearedFile(phone: Phone): string {
  return join(phone.peer.storageDir, "cleared.json");
}

it("keeps a whole photo that a stopped clear had listed, and says again that it has it", async () => {
  const { ada, join: joinAlbum, restart } = await newAlbum();
  const ben = await joinAlbum("Ben");
  const id = await sharePhoto(ada, [ben]);
  const { member } = await untilPhoto(ada, { name: NAME });
  const key = member.key;
  const [failed, own] = await openWithHeldKey(ada.peer, { key, timeoutMs: 5_000 });
  if (failed) throw failed;
  await own.del(`/held/${id}`);
  await untilPhoto(ben, { name: NAME, isReady: isMarked("onlyHere") });
  await ada.peer.stop();
  const group = { folderId: ada.folderId, driveKey: key, ids: [id] };
  const list = { version: 1, isCleanupOwed: false, groups: [group] };
  writeFileSync(clearedFile(ada), JSON.stringify(list));

  const back = await restart(ada);
  await untilPhoto(back, { name: NAME, isReady: isMarked("elsewhere") });
  await eventually(
    () => Promise.resolve(isListed(back)),
    (isOnList) => !isOnList,
    "the photo is off the list",
  );
  await untilPhoto(ben, { name: NAME, isReady: isMarked("elsewhere") });
}, 90_000);

const STEPS = [
  { step: "the photo is listed", isReached: (ada: Phone) => isListed(ada) },
  {
    step: "Ben answered",
    isReached: (_ada: Phone, ben: Phone) => hasLogged(ben, "holding.answered"),
  },
  { step: "the bytes are gone", isReached: (ada: Phone) => isCleanupOwed(ada) },
  { step: "the clear is done", isReached: (ada: Phone) => hasLogged(ada, "holding.cleared") },
];

function listOf(phone: Phone): string {
  try {
    return readFileSync(clearedFile(phone), "utf8");
  } catch {
    return "";
  }
}

function isListed(phone: Phone): boolean {
  return listOf(phone).includes('"ids"');
}

function isCleanupOwed(phone: Phone): boolean {
  return listOf(phone).includes('"isCleanupOwed":true');
}

function hasLogged(phone: Phone, name: string): boolean {
  return phone.peer.events.some(({ event }) => event === name);
}

it.each(STEPS)(
  "loses no photo when the phone stops once $step",
  async ({ isReached }) => {
    const { ada, join: joinAlbum, restart } = await newAlbum();
    const ben = await joinAlbum("Ben");
    await sharePhoto(ada, [ben]);
    await untilNotInUse();
    const clearing = clear(ada).catch(() => undefined);
    while (!isReached(ada, ben)) await new Promise((resolve) => setTimeout(resolve, 1));
    await ada.peer.stop();
    void clearing;

    const back = await restart(ada);
    const settled = await untilPhoto(back, {
      name: NAME,
      isReady: ({ mark, originalState }) => mark !== undefined || originalState === "cleared",
    });
    const [failed, storage] = await back.peer.store.storage();
    if (failed) throw failed;
    const [stored] = storage.albums;
    expect(stored?.marks?.elsewhere.count).toBe(settled.mark === undefined ? 0 : 1);
    expect(await isLoaded(ben)).toBe(true);
    expect(await isLoaded(back)).toBe(true);
    await eventually(
      () => Promise.resolve(isCleanupOwed(back)),
      (isOwed) => !isOwed,
      "the space is given back",
    );
  },
  90_000,
);
