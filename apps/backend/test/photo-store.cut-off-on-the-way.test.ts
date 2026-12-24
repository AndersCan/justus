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
  expect((await ada.store.deleteAlbum(id))[0]).toBeNull();
  const doraAgain = await turnOn(dora, {
    devices: true,
    unreadOnce: new Set([DRIVE_PATH_DELETED]),
  });
  await expect
    .poll(async () => (await doraAgain.store.folders()).folders, { timeout: 8_000 })
    .toEqual([]);
  await Promise.all([ada.store.close(), doraAgain.store.close()]);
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
