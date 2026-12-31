/** A saved yes, cut short before its place was written, whose drive proves to be another person's when the app starts again. */
import { expect, it } from "vite-plus/test";
import { identityMessage } from "../src/membership/records.ts";
import {
  askThroughNewLink,
  changeSaved,
  doraInAdasAlbum,
  phone,
  type Phone,
  type Reach,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 8_000 };

/** Dora is in Ada's album. Eve asked with a drive whose file is signed by Finn. Ada's phone is off. */
async function eveAskedWithFinnsDrive() {
  const { hub, ada, dora, id, doraKey, doraId } = await doraInAdasAlbum();
  await expect.poll(() => savedAlbum(ada.deps).holders?.[doraKey]).toBe(doraId);
  await expect.poll(() => savedAbout(ada, { identity: doraId }).note, PATIENT).toBe("in");
  const [eve, finn] = [phone(hub, "Eve"), phone(hub, "Finn")];
  await Promise.all([eve.store.ready(), finn.store.ready()]);
  await askThroughNewLink(eve, { admin: ada, albumId: id });
  async function asks() {
    return (await ada.store.requests()).requests;
  }
  await expect.poll(async () => (await asks()).length, PATIENT).toBe(1);
  const eveKey = (await asks())[0]?.requesterKey ?? "";
  await turnOff(ada);

  const [error, signed] = await finn.deps.drives.signAsIdentity(identityMessage(eveKey));
  if (error) throw error;
  const text = JSON.stringify({
    name: "Finn",
    identityKey: finn.store.identity(),
    identityPublicKey: signed.publicKey,
    identitySig: signed.signature,
  });
  await turnOff(finn);
  const eveId = eve.store.identity() ?? "";
  return { ada, dora, eve, doraId, doraKey, eveId, signedFor: { driveKey: eveKey, text } };
}

interface SavedYesOptions {
  identity: string;
  /** The drive they are let in with. */
  key: string;
}

/** The app stopped after it saved this yes, and before it wrote their place. */
function saveYes(admin: Phone, options: SavedYesOptions): void {
  const { identity, key } = options;
  changeSaved(admin.deps, (album) => {
    const counter = album.notes?.[identity]?.counter ?? 0;
    const yes = { name: "lettingIn", counter, wasListed: false, seat: { key, role: "member" } };
    return {
      ...album,
      answers: { ...album.answers, [identity]: "accepted" },
      standings: { ...album.standings, [identity]: yes },
    };
  });
}

interface AboutOptions {
  identity: string;
}

/** What Ada's phone saved about one person. */
function savedAbout(admin: Phone, options: AboutOptions) {
  const { identity } = options;
  const { answers, notes, standings, outOwed } = savedAlbum(admin.deps);
  return {
    answer: answers?.[identity],
    note: notes?.[identity]?.state,
    standing: standings?.[identity]?.name,
    isOutOwed: outOwed?.includes(identity) ?? false,
  };
}

interface HeldDriveOptions {
  signedFor: NonNullable<Reach["signedFor"]>;
}

/** Ada's app starts, and the drive of the saved yes opens only after `letOpen`. */
async function startWithHeldDrive(admin: Phone, options: HeldDriveOptions) {
  const { signedFor } = options;
  const { promise: opened, resolve: letOpen } = Promise.withResolvers<void>();
  const adaOn = await turnOn(admin, {
    devices: true,
    signedFor,
    beforeOpen: async (key) => {
      if (key === signedFor.driveKey) await opened;
    },
  });
  return { adaOn, letOpen };
}

it("an in note signed while the drive was read is followed by its out", async () => {
  const { ada, dora, eve, doraId, eveId, signedFor } = await eveAskedWithFinnsDrive();
  saveYes(ada, { identity: eveId, key: signedFor.driveKey });
  const { adaOn, letOpen } = await startWithHeldDrive(ada, { signedFor });
  await expect
    .poll(() => savedAbout(adaOn, { identity: eveId }), PATIENT)
    .toEqual({ answer: "accepted", note: "in", standing: "lettingIn", isOutOwed: false });
  letOpen();

  await expect
    .poll(() => savedAbout(adaOn, { identity: eveId }), PATIENT)
    .toEqual({ answer: undefined, note: "out", standing: "removed", isOutOwed: false });
  expect(savedAbout(adaOn, { identity: doraId })).toEqual({
    answer: "accepted",
    note: "in",
    standing: "inAlbum",
    isOutOwed: false,
  });
  await Promise.all([adaOn, dora, eve].map(({ store }) => store.close()));
}, 40_000);

it("a yes with no note signed yet ends without one", async () => {
  const { ada, dora, eve, eveId, signedFor } = await eveAskedWithFinnsDrive();
  await turnOff(eve);
  saveYes(ada, { identity: eveId, key: signedFor.driveKey });
  const { adaOn, letOpen } = await startWithHeldDrive(ada, { signedFor });
  expect(savedAbout(adaOn, { identity: eveId }).note).toBeUndefined();
  letOpen();

  await expect.poll(() => savedAbout(adaOn, { identity: eveId }).answer, PATIENT).toBeUndefined();
  await Promise.all([adaOn, dora].map(({ store }) => store.close()));
  expect(savedAbout(adaOn, { identity: eveId })).toEqual({
    answer: undefined,
    note: undefined,
    standing: "unknown",
    isOutOwed: false,
  });
}, 40_000);

it("somebody with a place of their own stays in when a second drive is refused", async () => {
  const { ada, dora, eve, doraId, doraKey, signedFor } = await eveAskedWithFinnsDrive();
  saveYes(ada, { identity: doraId, key: signedFor.driveKey });
  const { adaOn, letOpen } = await startWithHeldDrive(ada, { signedFor });
  expect(savedAbout(adaOn, { identity: doraId }).standing).toBe("lettingIn");
  letOpen();

  await expect
    .poll(() => savedAbout(adaOn, { identity: doraId }), PATIENT)
    .toEqual({ answer: undefined, note: "in", standing: "inAlbum", isOutOwed: false });
  expect(savedAlbum(adaOn.deps).holders).toEqual({ [doraKey]: doraId });
  await Promise.all([adaOn, dora, eve].map(({ store }) => store.close()));
}, 40_000);
