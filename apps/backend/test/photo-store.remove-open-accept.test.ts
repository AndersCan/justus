/** Accepts whose phones are off while the Admin removes somebody: only those that could let that person back in end. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { identityMessage } from "../src/membership/records.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import {
  FakeLoopbackServer,
  type FakeStoreDeps,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import {
  addFakeNode,
  createFakeHub,
  type FakeNode,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";

const DEVICE = "/device.json";

type Hub = ReturnType<typeof createFakeHub>;

interface Phone {
  hub: Hub;
  node: FakeNode;
  deps: FakeStoreDeps;
  store: PhotoStore;
}

interface Reach {
  /** The files that say whose drive it is can be read. */
  devices: boolean;
  /** A drive whose file somebody else signed: what a changed app can put there. */
  signedFor?: { driveKey: string; text: string };
  /** The phone cannot sign notes now. */
  isUnsigned?: boolean;
}

/** The parts of a saved album these tests change. */
interface SavedAlbum {
  answers?: Record<string, string>;
  holders?: Record<string, string>;
  notes?: Record<string, { state: string }>;
  outOwed?: string[];
}

function phone(hub: Hub, deviceName: string): Phone {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  return { hub, node, deps, store: createPhotoStore(deps) };
}

async function turnOff({ hub, node, store }: Phone): Promise<void> {
  await store.close();
  setFakeNodeConnected({ hub, node, connected: false });
}

async function turnOn({ hub, node, deps }: Phone, reach: Reach): Promise<Phone> {
  setFakeNodeConnected({ hub, node, connected: true });
  const again = restarted(deps);
  limitTo(reach, again);
  const store = createPhotoStore(again);
  await store.ready();
  return { hub, node, deps: again, store };
}

/** Without `devices`, no drive says whose it is, as when the only phone with that file is off. */
function limitTo(reach: Reach, deps: FakeStoreDeps): void {
  const sign = deps.drives.signAsIdentity.bind(deps.drives);
  deps.drives.signAsIdentity = async (message: Uint8Array) =>
    reach.isUnsigned ? [new Error("cannot sign now"), null] : sign(message);
  const openDrive = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await openDrive(...args);
    const [, drive] = opened;
    if (drive) {
      const readSmall = drive.readSmall.bind(drive);
      const readBytes = drive.readBytes.bind(drive);
      drive.readSmall = async (...asked: Parameters<Drive["readSmall"]>) => {
        const [path] = asked;
        if (path === DEVICE && !reach.devices) return undefined;
        const { signedFor } = reach;
        if (path === DEVICE && signedFor && signedFor.driveKey === drive.key) return signedFor.text;
        return readSmall(...asked);
      };
      drive.readBytes = async (...asked: Parameters<Drive["readBytes"]>) =>
        asked[0] === DEVICE && !reach.devices ? undefined : readBytes(...asked);
    }
    return opened;
  };
}

function stateFile(deps: FakeStoreDeps): string {
  return join(deps.storageDir, "justus.json");
}

function savedAlbum(deps: FakeStoreDeps): SavedAlbum {
  return JSON.parse(String(deps.fs.readFileSync(stateFile(deps), "utf8"))).folders[0];
}

function changeSaved(deps: FakeStoreDeps, change: (album: SavedAlbum) => SavedAlbum): void {
  const state = JSON.parse(String(deps.fs.readFileSync(stateFile(deps), "utf8")));
  state.folders[0] = change(state.folders[0]);
  deps.fs.writeFileSync(stateFile(deps), JSON.stringify(state));
}

/** Dora is in Ada's album, and Ada accepted Eve while Eve's phone was off. Ada's and Dora's phones are off now. */
async function eveAccepted() {
  const hub = createFakeHub();
  const [ada, dora, eve] = [phone(hub, "Ada"), phone(hub, "Dora"), phone(hub, "Eve")];
  await Promise.all([ada, dora, eve].map(({ store }) => store.ready()));
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey, invite } = created.folder;
  const doraKey = await joinAsMember(ada.store, id, dora.store, shareKey);
  const doraId = dora.store.identity() ?? "";
  const eveId = eve.store.identity() ?? "";
  await expect.poll(() => savedAlbum(ada.deps).holders?.[doraKey]).toBe(doraId);

  await eve.store.ask({ code: invite?.code ?? "", owner: ada.store.identity() ?? "" });
  const asks = async () => (await ada.store.requests()).requests;
  await expect.poll(async () => (await asks()).length, { timeout: 5_000 }).toBe(1);
  await turnOff(eve);
  const eveKey = (await asks())[0]?.requesterKey ?? "";
  expect((await ada.store.respond(id, eveKey, true, "reader"))[0]).toBeNull();
  await Promise.all([turnOff(ada), turnOff(dora)]);
  return { ada, eve, id, doraKey, doraId, eveId };
}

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

it("a Remove ends the accepts of the person removed, also one under an identity with no place in the album", async () => {
  const { ada, id, doraKey, doraId, eveId } = await eveAccepted();
  const other = "ab".repeat(32);
  changeSaved(ada.deps, (album) => ({
    ...album,
    answers: { ...album.answers, [doraId]: "accepted", [other]: "accepted" },
  }));
  const reach = { devices: false };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  expect(savedAlbum(adaAgain.deps).answers).toEqual({ [eveId]: "accepted" });
  await adaAgain.store.close();
}, 40_000);

it("a Remove of somebody nothing says the identity of ends every accept still waiting", async () => {
  const { ada, id, doraKey } = await eveAccepted();
  changeSaved(ada.deps, ({ holders = {}, ...album }) => {
    const { [doraKey]: _dora, ...others } = holders;
    return { ...album, holders: others };
  });
  const reach = { devices: false };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  expect(savedAlbum(adaAgain.deps).answers ?? {}).toEqual({});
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
