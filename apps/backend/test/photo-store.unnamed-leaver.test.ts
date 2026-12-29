/** Somebody leaves whose drive does not say on the Admin's phone whose it is. */
import { expect, it } from "vite-plus/test";
import {
  acceptAsk,
  askThroughNewLink,
  changeSaved,
  doraInAdasAlbum,
  eveAccepted,
  expectInAlbum,
  expectRemoved,
  fromOldVersion,
  phone,
  type Phone,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 20_000 };

/** Leaves the only album on the phone, and waits until the Admin's phone has seen that. */
async function leave(leaver: Phone, options: { admin: Phone }): Promise<void> {
  const [album] = (await leaver.store.folders()).folders;
  expect((await leaver.store.leaveAlbum(album?.id ?? ""))[0]).toBeNull();
  const whoLeft = async () => (await options.admin.store.folders()).folders[0]?.whoLeft?.length;
  await expect.poll(whoLeft, PATIENT).toBe(1);
}

function noteOf(identity: string, options: { on: Phone }): string | undefined {
  return savedAlbum(options.on.deps).notes?.[identity]?.state;
}

it("a leaver known from their ask alone is signed out", async () => {
  const { hub, ada, dora, id } = await doraInAdasAlbum();
  const ben = phone(hub, "Ben");
  await ben.store.ready();
  await askThroughNewLink(ben, { admin: ada, albumId: id });
  const benKey = await acceptAsk(ada, { albumId: id });
  const benId = ben.store.identity() ?? "";
  await expectInAlbum(ben);
  await expect.poll(() => noteOf(benId, { on: ada }), PATIENT).toBe("in");
  await turnOff(ada);
  const adaAgain = await turnOn(ada, { devices: true, hidden: benKey });

  await leave(ben, { admin: adaAgain });

  await expect.poll(() => noteOf(benId, { on: adaAgain }), PATIENT).toBe("out");
  await expect.poll(() => noteOf(benId, { on: dora }), PATIENT).toBe("out");
  await Promise.all([adaAgain, dora, ben].map((each) => each.store.close()));
}, 60_000);

it("somebody else whose drive gets its name after the leave stays in", async () => {
  const { ada, dora, eve, doraKey, eveKey, eveId } = await eveAccepted();
  changeSaved(ada.deps, fromOldVersion);
  const unnamed = new Set([doraKey, eveKey]);
  const adaAgain = await turnOn(ada, { devices: true, unnamed });
  const eveAgain = await turnOn(eve, { devices: true });
  const doraAgain = await turnOn(dora, { devices: true });
  await expectInAlbum(eveAgain);
  await expect.poll(() => noteOf(eveId, { on: adaAgain }), PATIENT).toBe("in");
  await turnOff(eveAgain);
  await leave(doraAgain, { admin: adaAgain });

  unnamed.delete(eveKey);
  const eveLast = await turnOn(eveAgain, { devices: true });
  await expect
    .poll(() => savedAlbum(adaAgain.deps).holders?.[eveKey] === eveId, PATIENT)
    .toBe(true);
  // Any "out" still owed is signed at the next start at the latest.
  await turnOff(adaAgain);
  const adaLast = await turnOn(adaAgain, { devices: true, unnamed });
  await expect.poll(() => savedAlbum(adaLast.deps).outOwed ?? [], PATIENT).not.toContain(eveId);

  expect(noteOf(eveId, { on: adaLast })).toBe("in");
  await expectInAlbum(eveLast);
  await Promise.all([adaLast, eveLast, doraAgain].map((each) => each.store.close()));
}, 60_000);

/** Nothing on Ada's phone says whose the two drives in her album are. Dora and Eve are in it, Eve with her phone off. */
async function bothUnnamed() {
  const { ada, dora, eve, id, doraKey, doraId, eveKey, eveId } = await eveAccepted();
  changeSaved(ada.deps, fromOldVersion);
  const unnamed = new Set([doraKey, eveKey]);
  const adaAgain = await turnOn(ada, { devices: true, unnamed });
  const eveAgain = await turnOn(eve, { devices: true });
  const doraAgain = await turnOn(dora, { devices: true });
  await expectInAlbum(eveAgain);
  await expect.poll(() => noteOf(eveId, { on: adaAgain }), PATIENT).toBe("in");
  await expect.poll(() => noteOf(doraId, { on: adaAgain }), PATIENT).toBe("in");
  await turnOff(eveAgain);
  const phones = { ada: adaAgain, dora: doraAgain, eve: eveAgain };
  return { ...phones, id, doraKey, doraId, eveKey, eveId, unnamed };
}

async function doraLeftUnnamed() {
  const album = await bothUnnamed();
  const { ada, dora, eveId } = album;
  await leave(dora, { admin: ada });
  function isEveOwed(): boolean | undefined {
    return savedAlbum(ada.deps).outOwed?.includes(eveId);
  }
  await expect.poll(isEveOwed, PATIENT).toBe(true);
  return album;
}

interface ServedOptions {
  by: Phone;
}

function isServed(identity: string, options: ServedOptions): boolean | undefined {
  const { node, deps } = options.by;
  const { shareKey = "" } = savedAlbum(deps);
  return node.mayServe?.({ identity, discoveryKey: deps.drives.discoveryKeyOf(shareKey) });
}

it("nobody is put out while a listed drive has no name, however often phones start and meet", async () => {
  const { ada, dora, eve, doraId, eveId, unnamed } = await doraLeftUnnamed();

  await turnOff(ada);
  const adaAgain = await turnOn(ada, { devices: true, unnamed });
  const eveAgain = await turnOn(eve, { devices: true });
  // Long enough for the start and the meeting to have signed an "out".
  await new Promise((resolve) => setTimeout(resolve, 3_000));

  expect(noteOf(eveId, { on: adaAgain })).toBe("in");
  const owed = savedAlbum(adaAgain.deps).outOwed ?? [];
  expect(owed.toSorted()).toEqual([doraId, eveId].toSorted());
  await expectInAlbum(eveAgain);
  await Promise.all([adaAgain, dora, eveAgain].map((each) => each.store.close()));
}, 60_000);

it("the leaver is signed out and the one who stays gets the album again once her drive is named", async () => {
  const { ada, dora, eve, doraId, eveKey, eveId, unnamed } = await doraLeftUnnamed();
  expect(isServed(eveId, { by: ada })).toBe(false);

  unnamed.delete(eveKey);
  const eveAgain = await turnOn(eve, { devices: true });

  await expect.poll(() => isServed(eveId, { by: ada }), PATIENT).toBe(true);
  await expect.poll(() => noteOf(doraId, { on: ada }), PATIENT).toBe("out");
  expect(savedAlbum(ada.deps).standings?.[eveId]?.name).toBe("inAlbum");
  expect(noteOf(eveId, { on: ada })).toBe("in");
  expect(isServed(doraId, { by: ada })).toBe(false);
  await expectInAlbum(eveAgain);
  await Promise.all([ada, dora, eveAgain].map((each) => each.store.close()));
}, 60_000);

it("whoever the Admin removes is signed out at once, also while another listed drive has no name", async () => {
  const { ada, dora, eve, id, doraKey, doraId } = await bothUnnamed();

  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  // The other members go by this note: without it they go on giving Dora new photos.
  await expect.poll(() => noteOf(doraId, { on: ada }), PATIENT).toBe("out");
  expect(isServed(doraId, { by: ada })).toBe(false);
  await Promise.all([ada, dora, eve].map((each) => each.store.close()));
}, 60_000);

it("somebody put out by the Remove of another one comes back through a new link", async () => {
  const { ada, dora, eve, id, doraKey, eveId } = await bothUnnamed();
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expect.poll(() => noteOf(eveId, { on: ada }), PATIENT).toBe("out");
  await turnOff(ada);
  const adaAgain = await turnOn(ada, { devices: true });
  const eveAgain = await turnOn(eve, { devices: true });
  await expectRemoved(eveAgain);

  await askThroughNewLink(eveAgain, { admin: adaAgain, albumId: id });
  await acceptAsk(adaAgain, { albumId: id });

  await expect.poll(() => noteOf(eveId, { on: adaAgain }), PATIENT).toBe("in");
  await expectInAlbum(eveAgain);
  expect(isServed(eveId, { by: adaAgain })).toBe(true);
  await Promise.all([adaAgain, dora, eveAgain].map((each) => each.store.close()));
}, 60_000);

it("somebody blocked since does not get the album again once their drive is named", async () => {
  const { ada, dora, eve, eveId } = await doraLeftUnnamed();

  await turnOff(ada);
  function isBlocked(identity: string): boolean {
    return identity === eveId;
  }
  const adaAgain = await turnOn(
    { ...ada, deps: Object.assign(ada.deps, { isBlocked }) },
    { devices: true, unnamed: new Set() },
  );

  await expect.poll(() => savedAlbum(adaAgain.deps).outOwed, PATIENT).toBeUndefined();
  expect(savedAlbum(adaAgain.deps).standings?.[eveId]?.name).not.toBe("inAlbum");
  expect(isServed(eveId, { by: adaAgain })).toBe(false);
  await Promise.all([adaAgain, dora, eve].map((each) => each.store.close()));
}, 60_000);
