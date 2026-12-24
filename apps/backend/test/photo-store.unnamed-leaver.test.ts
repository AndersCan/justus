/** Somebody leaves whose drive does not say on the Admin's phone whose it is. */
import { expect, it } from "vite-plus/test";
import {
  acceptAsk,
  askThroughNewLink,
  changeSaved,
  doraInAdasAlbum,
  eveAccepted,
  expectInAlbum,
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
