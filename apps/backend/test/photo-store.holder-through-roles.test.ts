/** An accept saves whose drive it is. What the Admin's phone does with the lists after that never loses it. */
import { expect, it } from "vite-plus/test";
import {
  acceptAsk,
  askThroughNewLink,
  doraInAdasAlbum,
  phone,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

it.each([0, 400])(
  "the holder of a drive stays saved while they become a Viewer and back, with a list that takes %i ms to read",
  async (slowMs) => {
    const { hub, ada, dora, id } = await doraInAdasAlbum();
    const ben = phone(hub, "Ben");
    await ben.store.ready();
    await askThroughNewLink(ben, { admin: ada, albumId: id });
    const benKey = await acceptAsk(ada, { albumId: id });
    const benId = ben.store.identity();
    await turnOff(ben);
    await turnOff(ada);
    expect(savedAlbum(ada.deps).areHoldersKnown).toBe(true);
    const adaAgain = await turnOn(ada, {
      devices: true,
      // Only what was saved can still say it.
      hidden: benKey,
      beforeRead: async (path) => {
        if (path === "/viewers.json") await wait(slowMs);
      },
    });
    const seen = new Set<string | undefined>();
    const watch = setInterval(() => seen.add(savedAlbum(adaAgain.deps).holders?.[benKey]), 5);
    for (let times = 0; times < 4; times += 1) {
      expect((await adaAgain.store.makeViewer(id, benKey))[0]).toBeNull();
      expect((await adaAgain.store.makeMember(id, benKey))[0]).toBeNull();
    }
    await wait(1_000);
    clearInterval(watch);
    expect([...seen]).toEqual([benId]);
    await Promise.all([adaAgain.store.close(), dora.store.close()]);
  },
  60_000,
);
