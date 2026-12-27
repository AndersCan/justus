/** Real phones: a computer without mobile data gets the photos of an album it keeps in full, and nothing lists the album for it. */
import { afterEach, expect, it } from "vite-plus/test";
import { sharedAlbum } from "./p2p-scenarios.ts";
import { eventually, realNet, type Net } from "./real-peers.ts";

const nets: Net[] = [];
afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

it("a restarted computer fetches an old and a new photo, and has both once the other phone is off", async () => {
  const net = await realNet();
  nets.push(net);
  const { admin, joiner, joinerFolderId } = await sharedAlbum(net, "Ada", "Computer");
  const choice = { folderId: joinerFolderId, isOn: true, mobileData: false };
  expect((await joiner.store.setKeepAll(choice))[0]).toBeNull();
  await joiner.stop();

  const computer = await net.peer("Computer", joiner.storageDir, { isUnmetered: true });
  const keptPhotos = (photos: number) =>
    eventually(
      async () => computer.events.filter(({ event }) => event === "holding.marked").length,
      (marked) => marked === photos,
      `${photos} photos kept on the computer`,
    );
  await keptPhotos(1);
  // Longer than one storage block, like a real display copy.
  const added = await admin.store.addBytes("b.jpg", new Uint8Array(200_000).fill(7));
  expect(added[0]).toBeNull();
  await keptPhotos(2);
  await admin.stop();

  const photos = await computer.store.list({ all: true });
  const here = Object.fromEntries(photos.map(({ name, holders }) => [name, holders?.here]));
  expect(here).toEqual({ "a.jpg": true, "b.jpg": true });
}, 60_000);
