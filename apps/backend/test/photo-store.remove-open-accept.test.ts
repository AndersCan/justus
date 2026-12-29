/** Accepts whose phones are off while the Admin removes somebody, or while a drive nobody holds goes off the lists. */
import { expect, it } from "vite-plus/test";
import { DRIVE_PATH_REQUESTS } from "../src/membership/join.ts";
import { identityMessage } from "../src/membership/records.ts";
import {
  changeSaved,
  eveAccepted,
  phone,
  savedAlbum,
  turnOff,
  turnOn,
  type Phone,
  type Reach,
} from "./fakes/limited-phone.ts";

it("a Remove leaves the accept of somebody else whose phone is off", async () => {
  const { ada, eve, id, doraKey } = await eveAccepted();
  const reach = { devices: false };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  reach.devices = true;
  const eveAgain = await turnOn(eve, reach);
  await expect
    .poll(async () => (await eveAgain.store.folders()).folders.length, { timeout: 8_000 })
    .toBe(1);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 40_000);

it("a Remove ends the accept of the person removed, and nobody else's", async () => {
  const { ada, id, doraKey, doraId, eveId } = await eveAccepted();
  const other = "ab".repeat(32);
  changeSaved(ada.deps, (album) => ({
    ...album,
    answers: { ...album.answers, [doraId]: "accepted", [other]: "accepted" },
  }));
  const reach = { devices: false };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  expect(savedAlbum(adaAgain.deps).answers).toEqual({ [eveId]: "accepted", [other]: "accepted" });
  await adaAgain.store.close();
}, 40_000);

it("a drive that nothing says the holder of ends each accept without a drive of its own", async () => {
  const { ada, id, doraKey, eveId } = await eveAccepted();
  const other = "ab".repeat(32);
  changeSaved(ada.deps, ({ holders = {}, answers, areHoldersKnown: _known, ...album }) => {
    const { [doraKey]: _dora, ...others } = holders;
    return { ...album, holders: others, answers: { ...answers, [other]: "accepted" } };
  });
  const reach = { devices: false, unread: new Set([DRIVE_PATH_REQUESTS]) };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  // Eve has a place of her own.
  await expect
    .poll(() => savedAlbum(adaAgain.deps).answers, { timeout: 8_000 })
    .toEqual({ [eveId]: "accepted" });
  await adaAgain.store.close();
}, 40_000);

/** Eve is in the album. The file on her drive is signed by Finn, which Ada's phone has not read yet. */
async function eveInWithFinnsDrive() {
  const { ada, eve, id, doraKey, doraId, eveId } = await eveAccepted();
  const [adaOn, eveOn] = [
    await turnOn(ada, { devices: true }),
    await turnOn(eve, { devices: true }),
  ];
  await expect.poll(() => noteOf(adaOn, eveId), { timeout: 8_000 }).toBe("in");
  await expect
    .poll(() => Object.values(savedAlbum(adaOn.deps).holders ?? {}), { timeout: 8_000 })
    .toContain(eveId);
  await Promise.all([turnOff(adaOn), turnOff(eveOn)]);
  const { holders = {} } = savedAlbum(ada.deps);
  const eveKey = Object.keys(holders).find((key) => holders[key] === eveId) ?? "";

  const finn = phone(ada.hub, "Finn");
  await finn.store.ready();
  const finnId = finn.store.identity() ?? "";
  const [error, signed] = await finn.deps.drives.signAsIdentity(identityMessage(eveKey));
  if (error) throw error;
  await turnOff(finn);
  const text = JSON.stringify({
    name: "Finn",
    identityKey: finnId,
    identityPublicKey: signed.publicKey,
    identitySig: signed.signature,
  });
  return { ada, id, doraId, doraKey, eveId, eveKey, finnId, signedFor: { driveKey: eveKey, text } };
}

function noteOf({ deps }: Phone, identity: string): string | undefined {
  return savedAlbum(deps).notes?.[identity]?.state;
}

it("somebody is signed out once the drive they asked with proves to be another's, and a Remove takes both", async () => {
  const { ada, id, doraId, eveId, eveKey, finnId, signedFor } = await eveInWithFinnsDrive();
  const adaAgain = await turnOn(ada, { devices: true, signedFor });
  await expect.poll(() => noteOf(adaAgain, eveId), { timeout: 8_000 }).toBe("out");
  expect(savedAlbum(adaAgain.deps).holders?.[eveKey]).toBe(finnId);
  expect((await adaAgain.store.removeMember(id, eveKey))[0]).toBeNull();

  expect(noteOf(adaAgain, finnId)).toBe("out");
  expect(noteOf(adaAgain, eveId)).toBe("out");
  expect(noteOf(adaAgain, doraId)).toBe("in");
  expect(savedAlbum(adaAgain.deps).outOwed).toBeUndefined();
  await adaAgain.store.close();
}, 40_000);

it("a Remove that is the first to read whose drive it is signs out who asked with it too", async () => {
  const { ada, id, doraId, eveId, eveKey, finnId, signedFor } = await eveInWithFinnsDrive();
  const reach: Reach = { devices: false, signedFor };
  const adaAgain = await turnOn(ada, reach);
  expect(savedAlbum(adaAgain.deps).holders?.[eveKey]).toBe(eveId);
  reach.devices = true;
  expect((await adaAgain.store.removeMember(id, eveKey))[0]).toBeNull();

  expect(noteOf(adaAgain, finnId)).toBe("out");
  expect(noteOf(adaAgain, eveId)).toBe("out");
  expect(noteOf(adaAgain, doraId)).toBe("in");
  await adaAgain.store.close();
}, 40_000);

it("a phone stopped after it read whose drive it is, and before it signed, signs after the restart", async () => {
  const { ada, eveId, eveKey, finnId, signedFor } = await eveInWithFinnsDrive();
  const stopped = await turnOn(ada, { devices: true, signedFor, isUnsigned: true });
  await expect
    .poll(() => savedAlbum(stopped.deps).holders?.[eveKey], { timeout: 8_000 })
    .toBe(finnId);
  expect(savedAlbum(stopped.deps).outOwed).toEqual([eveId]);
  expect(noteOf(stopped, eveId)).toBe("in");
  await turnOff(stopped);

  // Nothing proves the drive again: only what was saved says whose note is owed.
  const adaAgain = await turnOn(stopped, { devices: false });
  await expect.poll(() => noteOf(adaAgain, eveId), { timeout: 8_000 }).toBe("out");
  await expect.poll(() => savedAlbum(adaAgain.deps).outOwed).toBeUndefined();
  await adaAgain.store.close();
}, 40_000);

it("somebody with a drive of their own stays in when another drive saved as theirs is not", async () => {
  const { ada, id, doraId, doraKey, eveId, eveKey } = await eveInWithFinnsDrive();
  changeSaved(ada.deps, (album) => ({
    ...album,
    holders: { ...album.holders, [doraKey]: eveId },
  }));
  const adaAgain = await turnOn(ada, { devices: true });
  await expect
    .poll(() => savedAlbum(adaAgain.deps).holders, { timeout: 8_000 })
    .toEqual({ [doraKey]: doraId, [eveKey]: eveId });
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  expect(noteOf(adaAgain, doraId)).toBe("out");
  expect(noteOf(adaAgain, eveId)).toBe("in");
  await adaAgain.store.close();
}, 40_000);

it("somebody just let in, whose drive is not listed yet, stays in when another drive changes hands", async () => {
  const { ada, eve, doraId, doraKey, eveId } = await eveAccepted();
  const other = "ab".repeat(32);
  changeSaved(ada.deps, (album) => ({
    ...album,
    holders: { ...album.holders, [doraKey]: other },
  }));
  const adaAgain = await turnOn(ada, { devices: true });
  await expect.poll(() => noteOf(adaAgain, other), { timeout: 8_000 }).toBe("out");
  expect(savedAlbum(adaAgain.deps).holders?.[doraKey]).toBe(doraId);
  expect(savedAlbum(adaAgain.deps).answers).toMatchObject({ [eveId]: "accepted" });

  const eveAgain = await turnOn(eve, { devices: true });
  await expect
    .poll(async () => (await eveAgain.store.folders()).folders.length, { timeout: 8_000 })
    .toBe(1);
  await expect.poll(() => noteOf(adaAgain, eveId), { timeout: 8_000 }).toBe("in");
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 40_000);
