/** A Remove of somebody the Admin's phone cannot name: v0.6.0 did not keep whose drive is whose. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_REQUESTS } from "../src/membership/join.ts";
import { boxKeyOf, sealedAskBytes } from "../src/membership/records.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import {
  acceptAsk,
  changeSaved,
  doraInAdasAlbum,
  eveAccepted,
  fileOn,
  fromOldVersion,
  phone,
  type Phone,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

interface GivesOptions {
  shareKey: string;
  identity: string;
}

/** Whether this phone gives somebody the album's lists. */
function gives(on: Phone, options: GivesOptions): boolean | undefined {
  const { shareKey, identity } = options;
  const discoveryKey = on.deps.drives.discoveryKeyOf(shareKey);
  return on.deps.node.mayServe?.({ identity, discoveryKey });
}

async function identityDriveOf(who: Phone, options: { on: Phone }) {
  const { drives } = options.on.deps;
  const [error, drive] = await drives.open(who.store.identity() ?? "", { timeoutMs: 1_000 });
  if (error) throw error;
  return drive;
}

/** Dora's and Wim's drives are on Ada's lists. A changed app makes Dora's ask name Wim's. */
async function doraNamesWimsDrive() {
  const { hub, ada, dora, id, shareKey, doraKey, doraId } = await doraInAdasAlbum();
  const wim = phone(hub, "Wim");
  await wim.store.ready();
  const wimKey = await joinAsMember(ada.store, id, wim.store, shareKey);
  const code = (await ada.store.folders()).folders[0]?.invite?.code ?? "";
  await Promise.all([ada, wim].map(turnOff));
  const device = await (
    await identityDriveOf(ada, { on: dora })
  ).readSmall("/device.json", 100_000);
  const [failed, sealedKey] = dora.deps.drives.sealFor(
    boxKeyOf(device ?? null) ?? "",
    sealedAskBytes({ key: wimKey, identity: doraId, invite: code }),
  );
  if (failed) throw failed;
  const ask = { sealedKey, requesterName: "Dora", invite: code, requestedAt: Date.now() };
  const outbox = JSON.stringify({ version: 1, requests: { [`invite:${code}`]: ask } });
  const ownDrive = await identityDriveOf(dora, { on: dora });
  await ownDrive.put(DRIVE_PATH_REQUESTS, Buffer.from(outbox));
  changeSaved(ada.deps, fromOldVersion);
  return { ada, dora, id, shareKey, doraKey, doraId, wimKey };
}

it("their accept ends and they get nothing, also when their ask names the drive of somebody else", async () => {
  const { ada, dora, id, shareKey, doraKey, doraId } = await doraNamesWimsDrive();
  const adaAgain = await turnOn(ada, { devices: false });
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  const { answers, holders, notes } = savedAlbum(adaAgain.deps);
  expect({ answers, holders, note: notes?.[doraId] }).toEqual({ answers: {} });
  expect(gives(adaAgain, { shareKey, identity: doraId })).toBe(false);
  await Promise.all([adaAgain.store.close(), dora.store.close()]);
}, 40_000);

it("the phones of the others stop too, though they have the note that let the person in", async () => {
  const { hub, ada, dora, id, shareKey, doraKey, doraId } = await doraInAdasAlbum();
  const cyrus = phone(hub, "Cyrus");
  await cyrus.store.ready();
  await joinAsMember(ada.store, id, cyrus.store, shareKey);
  const holderOnCyrus = () => savedAlbum(cyrus.deps).holders?.[doraKey];
  await expect.poll(holderOnCyrus, { timeout: 8_000 }).toBe(doraId);
  await Promise.all([ada, dora, cyrus].map(turnOff));
  for (const each of [ada, dora, cyrus]) changeSaved(each.deps, fromOldVersion);
  const adaAgain = await turnOn(ada, { devices: true, hidden: doraKey });
  const doraAgain = await turnOn(dora, { devices: true });
  const cyrusAgain = await turnOn(cyrus, { devices: true });
  const noteOnCyrus = () => savedAlbum(cyrusAgain.deps).notes?.[doraId]?.state;
  await expect.poll(noteOnCyrus, { timeout: 8_000 }).toBe("in");

  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  expect(gives(adaAgain, { shareKey, identity: doraId })).toBe(false);
  await expect
    .poll(() => gives(cyrusAgain, { shareKey, identity: doraId }), { timeout: 8_000 })
    .toBe(false);
  await Promise.all([adaAgain, doraAgain, cyrusAgain].map(({ store }) => store.close()));
}, 60_000);

it("a yes to an ask that was taken back leaves the person whose drive it named on the lists", async () => {
  const { ada, dora, id, shareKey, doraKey, wimKey } = await doraNamesWimsDrive();
  const adaAgain = await turnOn(ada, { devices: false });
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  const asks = async () => (await adaAgain.store.requests()).requests;
  await expect.poll(async () => (await asks())[0]?.requesterKey, { timeout: 8_000 }).toBe(wimKey);
  const askedBy = (await asks())[0]?.requesterIdentity;
  const ownDrive = await identityDriveOf(dora, { on: dora });
  await ownDrive.put(
    DRIVE_PATH_REQUESTS,
    Buffer.from(JSON.stringify({ version: 1, requests: {} })),
  );

  const [error] = await adaAgain.store.respond(id, wimKey, true, "member", { askedBy });
  expect(error?.message).toBe("The request was cancelled");
  expect(fileOn(ada, { drive: shareKey, path: DRIVE_PATH_MEMBERS })).toContain(wimKey);
  await Promise.all([adaAgain.store.close(), dora.store.close()]);
}, 40_000);

it("a Remove does not wait longer for each link that was turned off before", async () => {
  const { ada, id, doraKey, doraId, eveId } = await eveAccepted();
  const retiredInvites = Array.from({ length: 5 }, (_, index) => String(index).repeat(64));
  const holders = { [doraKey]: doraId };
  changeSaved(ada.deps, (album) => ({ ...fromOldVersion(album), holders, retiredInvites }));
  const adaAgain = await turnOn(ada, { devices: false });
  const { drives } = adaAgain.deps;
  const open = drives.open.bind(drives);
  // Eve's phone is off, and what she asked with never arrives.
  drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await open(...args);
    if (opened[1]?.key === eveId) opened[1].readSmall = () => new Promise(() => {});
    return opened;
  };
  const startedAt = Date.now();
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  expect(Date.now() - startedAt).toBeLessThan(6_000);
  await adaAgain.store.close();
}, 40_000);

it("an ask that names a drive of another album makes nobody its holder", async () => {
  const { hub, ada, id } = await doraInAdasAlbum();
  const [wim, mal] = [phone(hub, "Wim"), phone(hub, "Mal")];
  await Promise.all([wim.store.ready(), mal.store.ready()]);
  const [failed, created] = await ada.store.createFolder("Work");
  if (failed) throw new Error(failed.message);
  const { folder } = created;
  const wimKey = await joinAsMember(ada.store, folder.id, wim.store, folder.shareKey);
  // Mal's changed app names Wim's drive for the other album.
  const { drives } = mal.deps;
  const sealFor = drives.sealFor.bind(drives);
  const code = (await ada.store.folders()).folders.find((one) => one.id === id)?.invite?.code ?? "";
  const identity = mal.store.identity() ?? "";
  drives.sealFor = (boxKey: string) =>
    sealFor(boxKey, sealedAskBytes({ key: wimKey, identity, invite: code }));
  const owner = ada.store.identity() ?? "";
  await Promise.all([ada, wim].map(turnOff));
  const adaAgain = await turnOn(ada, { devices: false });
  await mal.store.ask({ code, owner });
  expect(await acceptAsk(adaAgain, { albumId: id })).toBe(wimKey);
  const saved = String(ada.deps.fs.readFileSync(join(ada.deps.storageDir, "justus.json"), "utf8"));
  expect(saved).not.toContain(`"${wimKey}":"${identity}"`);
  await Promise.all([adaAgain, mal].map(({ store }) => store.close()));
}, 40_000);
