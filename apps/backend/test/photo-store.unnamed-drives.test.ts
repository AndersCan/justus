/** The Admin's phone knows whose each listed drive is: one that nothing says the holder of goes off the lists, once. */
import { expect, it } from "vite-plus/test";
import { DRIVE_PATH_MEMBERS } from "../src/membership/join.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import {
  acceptAsk,
  askThroughNewLink,
  changeSaved,
  doraInAdasAlbum,
  doraWithAPhoto,
  expectInAlbum,
  expectRemoved,
  fileOn,
  fromOldVersion,
  phone,
  type Phone,
  photosOn,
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

async function untilLooked(admin: Phone): Promise<void> {
  await expect.poll(() => savedAlbum(admin.deps).areHoldersKnown, PATIENT).toBe(true);
}

function membersOn(admin: Phone, options: { shareKey: string }): string[] {
  const text = fileOn(admin, { drive: options.shareKey, path: DRIVE_PATH_MEMBERS });
  return Object.keys(JSON.parse(text).members);
}

async function closeAll(phones: readonly Phone[]): Promise<void> {
  await Promise.all(phones.map(({ store }) => store.close()));
}

/** Dora, who added `dora.jpg`, and Cy are in Ada's album as v0.6.0 left it. All phones are off. */
async function albumFromBefore() {
  const { hub, ada, dora, id, shareKey, doraKey, doraId } = await doraWithAPhoto();
  const cy = phone(hub, "Cy");
  await cy.store.ready();
  const cyKey = await joinAsMember(ada.store, id, cy.store, shareKey);
  await expect.poll(() => photosOn(cy), PATIENT).toEqual(["dora.jpg"]);
  await Promise.all([ada, dora, cy].map(turnOff));
  for (const each of [ada, dora, cy]) changeSaved(each.deps, fromOldVersion);
  const cyId = cy.store.identity() ?? "";
  return { ada, dora, cy, id, shareKey, doraKey, doraId, cyKey, cyId };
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
  await closeAll([adaAgain, dora, ben]);
}, 60_000);

it("nobody goes off the lists when each drive says whose it is", async () => {
  const { ada, dora, cy, shareKey, doraKey, doraId, cyKey, cyId } = await albumFromBefore();
  const adaAgain = await turnOn(ada, { devices: true });
  await untilLooked(adaAgain);
  expect(membersOn(adaAgain, { shareKey }).toSorted()).toEqual([doraKey, cyKey].toSorted());
  expect(savedAlbum(adaAgain.deps).holders).toEqual({ [doraKey]: doraId, [cyKey]: cyId });
  const others = [await turnOn(dora, { devices: true }), await turnOn(cy, { devices: true })];
  for (const each of others) await expectInAlbum(each);
  await closeAll([adaAgain, ...others]);
}, 60_000);

it("whose drive nothing names goes and hears so, the others stay, every photo stays, and a new link lets them in", async () => {
  const { ada, dora, cy, id, shareKey, doraKey, doraId, cyKey, cyId } = await albumFromBefore();
  const adaAgain = await turnOn(ada, { devices: true, unnamed: new Set([doraKey]) });
  await untilLooked(adaAgain);
  expect(membersOn(adaAgain, { shareKey })).toEqual([cyKey]);
  const cyAgain = await turnOn(cy, { devices: true });
  await expect.poll(() => noteOf(doraId, { on: cyAgain }), PATIENT).toBe("out");
  await expect.poll(() => noteOf(cyId, { on: adaAgain }), PATIENT).toBe("in");
  await expectInAlbum(cyAgain);
  const doraAgain = await turnOn(dora, { devices: true });
  await expectRemoved(doraAgain);
  for (const each of [adaAgain, cyAgain, doraAgain]) {
    expect(await photosOn(each)).toEqual(["dora.jpg"]);
  }

  await askThroughNewLink(doraAgain, { admin: adaAgain, albumId: id });
  await acceptAsk(adaAgain, { albumId: id });
  await expectInAlbum(doraAgain);
  await expect.poll(() => noteOf(doraId, { on: cyAgain }), PATIENT).toBe("in");
  expect((await doraAgain.store.addBytes("new.jpg", Buffer.from("new")))[0]).toBeNull();
  for (const each of [adaAgain, cyAgain, doraAgain]) {
    await expect.poll(() => photosOn(each), PATIENT).toEqual(["dora.jpg", "new.jpg"]);
  }
  await closeAll([adaAgain, cyAgain, doraAgain]);
}, 90_000);

it("somebody whose drive nothing names leaves, and nobody else goes", async () => {
  const { ada, dora, cy, shareKey, doraKey, doraId, cyKey, cyId } = await albumFromBefore();
  const [doraAgain, cyAgain] = [
    await turnOn(dora, { devices: true }),
    await turnOn(cy, { devices: true }),
  ];
  const [album] = (await doraAgain.store.folders()).folders;
  expect((await doraAgain.store.leaveAlbum(album?.id ?? ""))[0]).toBeNull();
  const adaAgain = await turnOn(ada, { devices: true, unnamed: new Set([doraKey]) });
  await untilLooked(adaAgain);
  await expect.poll(() => noteOf(doraId, { on: cyAgain }), PATIENT).toBe("out");
  await expect.poll(() => noteOf(cyId, { on: adaAgain }), PATIENT).toBe("in");
  expect(membersOn(adaAgain, { shareKey })).toEqual([cyKey]);
  await expectInAlbum(cyAgain);
  await closeAll([adaAgain, doraAgain, cyAgain]);
}, 60_000);

it("the photos of somebody the Admin removes leave, also when nothing names their drive", async () => {
  const { ada, id, shareKey, doraKey, cyKey } = await albumFromBefore();
  const adaAgain = await turnOn(ada, { devices: true, unnamed: new Set([doraKey]) });
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
  await expect.poll(() => photosOn(adaAgain), PATIENT).toEqual([]);
  expect(membersOn(adaAgain, { shareKey })).toEqual([cyKey]);
  await adaAgain.store.close();
}, 60_000);

it.each([
  { what: "the lists", path: DRIVE_PATH_MEMBERS },
  { what: "the list of removed people", path: "/removed-people.json" },
  { what: "the file that says whose a drive is", path: "/device.json" },
])(
  "nobody goes while $what cannot be read, and the next start tries again",
  async ({ path }) => {
    const { ada, shareKey, doraKey, cyKey } = await albumFromBefore();
    const both = [doraKey, cyKey].toSorted();
    const adaAgain = await turnOn(ada, { devices: true, broken: new Set([path]) });
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(savedAlbum(adaAgain.deps).areHoldersKnown).toBeUndefined();
    expect(membersOn(adaAgain, { shareKey }).toSorted()).toEqual(both);
    await turnOff(adaAgain);

    const adaLast = await turnOn(adaAgain, { devices: true });
    await untilLooked(adaLast);
    expect(membersOn(adaLast, { shareKey }).toSorted()).toEqual(both);
    await adaLast.store.close();
  },
  60_000,
);

it("looks once: a drive whose holder is lost later stays on the lists", async () => {
  const { ada, shareKey, doraKey, cyKey } = await albumFromBefore();
  const adaAgain = await turnOn(ada, { devices: true });
  await untilLooked(adaAgain);
  await turnOff(adaAgain);
  changeSaved(adaAgain.deps, ({ holders: _holders, ...album }) => album);
  const adaLast = await turnOn(adaAgain, { devices: false });
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expect(membersOn(adaLast, { shareKey }).toSorted()).toEqual([doraKey, cyKey].toSorted());
  await adaLast.store.close();
}, 60_000);

it("who v1.4.0 held back stays when their drive has a name by now, and is out when it has none", async () => {
  const { ada, shareKey, doraKey, doraId, cyKey, cyId } = await albumFromBefore();
  const suspected = { name: "removing", counter: 1, wasListed: true };
  changeSaved(ada.deps, (album) => ({
    ...album,
    outOwed: [doraId, cyId],
    standings: { [doraId]: suspected, [cyId]: suspected },
  }));
  const adaAgain = await turnOn(ada, { devices: true, unnamed: new Set([doraKey]) });
  await expect.poll(() => savedAlbum(adaAgain.deps).outOwed, PATIENT).toBeUndefined();
  expect(noteOf(doraId, { on: adaAgain })).toBe("out");
  expect(noteOf(cyId, { on: adaAgain })).not.toBe("out");
  expect(savedAlbum(adaAgain.deps).standings?.[cyId]?.name).toBe("inAlbum");
  expect(membersOn(adaAgain, { shareKey })).toEqual([cyKey]);
  await adaAgain.store.close();
}, 60_000);

it("somebody whose drive went is signed out too when the phone stopped right after the lists were written", async () => {
  const { ada, shareKey, doraKey, doraId, cyKey, cyId } = await albumFromBefore();
  const before = savedAlbum(ada.deps);
  const unnamed = new Set([doraKey]);
  const adaAgain = await turnOn(ada, { devices: true, unnamed, isUnsigned: true });
  await untilLooked(adaAgain);
  await turnOff(adaAgain);
  // As saved before the look: nothing says that it was done.
  changeSaved(adaAgain.deps, () => before);

  const adaLast = await turnOn(adaAgain, { devices: true, unnamed });
  await expect.poll(() => noteOf(doraId, { on: adaLast }), PATIENT).toBe("out");
  expect(noteOf(cyId, { on: adaLast })).not.toBe("out");
  expect(membersOn(adaLast, { shareKey })).toEqual([cyKey]);
  expect(await photosOn(adaLast)).toEqual(["dora.jpg"]);
  await adaLast.store.close();
}, 60_000);

// A look at a new album would make a copy into it start over.
it("a new album is not looked at", async () => {
  const { hub } = await doraWithAPhoto();
  const admin = phone(hub, "Eve");
  await admin.store.ready();
  const [error] = await admin.store.createFolder("Best");
  expect(error).toBeNull();
  expect(savedAlbum(admin.deps).areHoldersKnown).toBe(true);
  await admin.store.close();
});
