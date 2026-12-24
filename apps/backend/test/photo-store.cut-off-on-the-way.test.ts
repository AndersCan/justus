/** Things a phone finds out at a bad moment: it is stopped, or a file is a little late. */
import { expect, it } from "vite-plus/test";
import { DRIVE_PATH_DELETED } from "../src/albums/lifecycle.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import { phone, savedAlbum, turnOff, turnOn } from "./fakes/limited-phone.ts";

const STRANGER = "ee".repeat(32);

async function doraInAdasAlbum() {
  const hub = createFakeHub();
  const [ada, dora] = [phone(hub, "Ada"), phone(hub, "Dora")];
  await Promise.all([ada.store.ready(), dora.store.ready()]);
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey } = created.folder;
  const doraKey = await joinAsMember(ada.store, id, dora.store, shareKey);
  const doraId = dora.store.identity() ?? "";
  await expect.poll(() => savedAlbum(ada.deps).holders?.[doraKey]).toBe(doraId);
  return { hub, ada, dora, id, doraId };
}

it("somebody who left is signed out after a restart when the Admin's phone could not sign at once", async () => {
  const { ada, dora, doraId } = await doraInAdasAlbum();
  const noteOfDora = () => savedAlbum(ada.deps).notes?.[doraId]?.state;
  await expect.poll(noteOfDora, { timeout: 5_000 }).toBe("in");
  await turnOff(ada);
  const unsigned = await turnOn(ada, { devices: true, isUnsigned: true });
  const albumOnDora = (await dora.store.folders()).folders[0]?.id ?? "";
  expect((await dora.store.leaveAlbum(albumOnDora))[0]).toBeNull();
  await expect
    .poll(async () => (await unsigned.store.status()).members.length, { timeout: 8_000 })
    .toBe(1);
  expect(savedAlbum(unsigned.deps).notes?.[doraId]?.state).toBe("in");
  await Promise.all([turnOff(unsigned), turnOff(dora)]);

  const adaAgain = await turnOn(unsigned, { devices: true });
  await expect
    .poll(() => savedAlbum(adaAgain.deps).notes?.[doraId]?.state, { timeout: 8_000 })
    .toBe("out");
  await adaAgain.store.close();
}, 40_000);

it("a delete note that arrives while the phone starts is acted on in the same start", async () => {
  const { ada, dora, id } = await doraInAdasAlbum();
  await turnOff(dora);
  const files = new Set([DRIVE_PATH_DELETED]);
  const unaware = await turnOn(dora, { devices: true, unread: files });
  expect((await ada.store.deleteAlbum(id))[0]).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect((await unaware.store.folders()).folders).toHaveLength(1);
  // Nobody is on who could write anything more: no change tells Dora's phone to look again.
  await Promise.all([turnOff(ada), turnOff(unaware)]);
  const doraAgain = await turnOn(unaware, { devices: true, unreadOnce: files });
  await expect
    .poll(async () => (await doraAgain.store.folders()).folders, { timeout: 8_000 })
    .toEqual([]);
  await doraAgain.store.close();
}, 40_000);

it("the drive of an ask is given to everybody only while the ask waits", async () => {
  const { hub, ada, id } = await doraInAdasAlbum();
  const eve = phone(hub, "Eve");
  await eve.store.ready();
  const invite = (await ada.store.folders()).folders[0]?.invite;
  await eve.store.ask({ code: invite?.code ?? "", owner: ada.store.identity() ?? "" });
  async function asks() {
    return (await ada.store.requests()).requests;
  }
  await expect.poll(async () => (await asks()).length, { timeout: 5_000 }).toBe(1);
  const key = (await asks())[0]?.requesterKey ?? "";
  function isGiven(): boolean | undefined {
    const discoveryKey = eve.deps.drives.discoveryKeyOf(key);
    return eve.deps.node.mayServe?.({ identity: STRANGER, discoveryKey });
  }
  expect(isGiven()).toBe(true);

  expect((await ada.store.respond(id, key, false))[0]).toBeNull();
  await expect.poll(isGiven, { timeout: 5_000 }).toBe(false);
  await Promise.all([ada.store.close(), eve.store.close()]);
}, 40_000);

it("a member tells somebody they never met of the deleted album, by the note about them that arrives later", async () => {
  const hub = createFakeHub();
  const [ada, dora, cyrus] = [phone(hub, "Ada"), phone(hub, "Dora"), phone(hub, "Cyrus")];
  await Promise.all([ada, dora, cyrus].map(({ store }) => store.ready()));
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey } = created.folder;
  await joinAsMember(ada.store, id, dora.store, shareKey);
  await turnOff(dora);
  const hidden = await joinAsMember(ada.store, id, cyrus.store, shareKey);
  const cyrusId = cyrus.store.identity() ?? "";
  await expect
    .poll(() => savedAlbum(cyrus.deps).notes?.[cyrusId]?.state, { timeout: 8_000 })
    .toBe("in");
  await turnOff(cyrus);
  // Dora's phone hears of the delete without a word about Cyrus.
  const doraAgain = await turnOn(dora, { devices: true, hidden, isWithoutNotes: true });
  expect((await ada.store.deleteAlbum(id))[0]).toBeNull();
  await expect
    .poll(async () => (await doraAgain.store.folders()).folders, { timeout: 8_000 })
    .toEqual([]);
  await Promise.all([turnOff(ada), turnOff(doraAgain)]);

  const doraLast = await turnOn(doraAgain, { devices: true, hidden });
  const cyrusAgain = await turnOn(cyrus, { devices: true });
  await expect
    .poll(async () => (await cyrusAgain.store.folders()).folders, { timeout: 8_000 })
    .toEqual([]);
  await Promise.all([doraLast.store.close(), cyrusAgain.store.close()]);
}, 60_000);
