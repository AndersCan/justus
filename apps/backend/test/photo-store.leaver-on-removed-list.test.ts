/** Somebody who left is on the album's removed list, so a phone that knew them only by their "in" note stops giving them the album. */
import { expect, it } from "vite-plus/test";
import {
  acceptAsk,
  askThroughNewLink,
  changeSaved,
  doraInAdasAlbum,
  eveAccepted,
  expectInAlbum,
  fileOn,
  savedAlbum,
  turnOn,
} from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 20_000 };
const REMOVED = "/removed-people.json";

it.each([{ isLate: false }, { isLate: true }])(
  "a phone without the leaver's notes learns from the lists that they left, removed list late: $isLate",
  async ({ isLate }) => {
    const { ada, dora, eve, eveKey, eveId } = await eveAccepted();
    const admin = await turnOn(ada, { devices: true });
    const leaver = await turnOn(eve, { devices: true });
    await expectInAlbum(leaver);
    // Dora heard Eve's "in" note, and has read no lists that name her.
    changeSaved(dora.deps, (album) => ({
      ...album,
      standings: { ...album.standings, [eveId]: { name: "inAlbum", counter: 1, wasListed: false } },
    }));
    const [album] = (await leaver.store.folders()).folders;
    expect((await leaver.store.leaveAlbum(album?.id ?? ""))[0]).toBeNull();
    await expect.poll(() => savedAlbum(admin.deps).notes?.[eveId]?.state, PATIENT).toBe("out");
    await expect.poll(() => savedAlbum(admin.deps).holders?.[eveKey], PATIENT).toBeUndefined();

    const unread = new Set(isLate ? [REMOVED] : []);
    const late = await turnOn(dora, { devices: true, isWithoutNotes: true, unread });
    if (isLate) {
      // The lists of people are here, and the removed list is not.
      await expect.poll(() => savedAlbum(late.deps).holders?.[eveKey], PATIENT).toBeUndefined();
      unread.clear();
    }
    const standing = () => savedAlbum(late.deps).standings?.[eveId]?.name;
    await expect.poll(standing, PATIENT).toBe("removed");
    await Promise.all([admin.store.close(), leaver.store.close(), late.store.close()]);
  },
  90_000,
);

it("somebody who left can come back, and is off the removed list then", async () => {
  const { ada, dora, id, shareKey, doraId } = await doraInAdasAlbum();
  await expect.poll(() => savedAlbum(ada.deps).notes?.[doraId]?.state, PATIENT).toBe("in");
  const [album] = (await dora.store.folders()).folders;
  expect((await dora.store.leaveAlbum(album?.id ?? ""))[0]).toBeNull();
  const listed = () => fileOn(ada, { drive: shareKey, path: REMOVED });
  await expect.poll(listed, PATIENT).toContain(doraId);
  await expect.poll(() => savedAlbum(ada.deps).notes?.[doraId]?.state, PATIENT).toBe("out");
  // Nothing calls it a Remove on the Admin's phone.
  expect(savedAlbum(ada.deps)).not.toHaveProperty("removals");
  expect((await dora.store.folders()).folders).toEqual([]);

  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await acceptAsk(ada, { albumId: id });
  await expectInAlbum(dora);
  expect(listed()).not.toContain(doraId);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 60_000);
