/** Drives on the lists that the Admin's phone cannot name, as v0.6.0 did not keep whose they are, and asks that name the drive of another. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_REQUESTS } from "../src/membership/join.ts";
import { boxKeyOf, sealedAskBytes } from "../src/membership/records.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import {
  changeSaved,
  doraInAdasAlbum,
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
  return { ada, dora, shareKey, doraId, doraKey, wimKey };
}

it("their accept ends and they get nothing, also when their ask names the drive of somebody else", async () => {
  const { ada, dora, shareKey, doraId, doraKey, wimKey } = await doraNamesWimsDrive();
  const unnamed = new Set([doraKey, wimKey]);
  const adaAgain = await turnOn(ada, { devices: false, unnamed });
  const noteOnAda = () => savedAlbum(adaAgain.deps).notes?.[doraId]?.state;
  await expect.poll(noteOnAda, { timeout: 15_000 }).toBe("out");
  const { answers, holders } = savedAlbum(adaAgain.deps);
  expect({ answers, holders }).toEqual({ answers: {}, holders: {} });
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
  const adaAgain = await turnOn(ada, { devices: true, unnamed: new Set([doraKey]) });
  const doraAgain = await turnOn(dora, { devices: true });
  const cyrusAgain = await turnOn(cyrus, { devices: true });
  const noteOnCyrus = () => savedAlbum(cyrusAgain.deps).notes?.[doraId]?.state;
  await expect.poll(noteOnCyrus, { timeout: 15_000 }).toBe("out");

  expect(gives(adaAgain, { shareKey, identity: doraId })).toBe(false);
  await expect
    .poll(() => gives(cyrusAgain, { shareKey, identity: doraId }), { timeout: 8_000 })
    .toBe(false);
  await Promise.all([adaAgain, doraAgain, cyrusAgain].map(({ store }) => store.close()));
}, 60_000);

it("an ask that names a drive of another album cannot be accepted, and lists nobody", async () => {
  const { hub, ada, id, shareKey } = await doraInAdasAlbum();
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
  const asks = async () => (await adaAgain.store.requests()).requests;
  await expect.poll(async () => (await asks())[0]?.requesterKey, { timeout: 8_000 }).toBe(wimKey);

  const shown = { askedBy: identity };
  const [refused] = await adaAgain.store.respond(id, wimKey, true, "member", shown);
  expect(refused?.message).toBe("The request names a drive of another album");
  expect(fileOn(adaAgain, { drive: shareKey, path: DRIVE_PATH_MEMBERS })).not.toContain(wimKey);
  const saved = String(ada.deps.fs.readFileSync(join(ada.deps.storageDir, "justus.json"), "utf8"));
  expect(saved).not.toContain(`"${wimKey}":"${identity}"`);
  expect((await adaAgain.store.respond(id, wimKey, false, "member", shown))[0]).toBeNull();
  expect(await asks()).toEqual([]);
  await Promise.all([adaAgain, mal].map(({ store }) => store.close()));
}, 40_000);
