/** Real phones: originals that were cleared on a person's computer are not "everything" to their phone. */
import { afterEach, expect, it } from "vite-plus/test";
import {
  addTo,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  untilPhoto,
} from "../originals-album.ts";
import { photoOf } from "../originals-files.ts";
import { eventually } from "../real-peers.ts";
import { FakeLoopbackServer } from "../fakes/fake-store-deps.ts";

const WAIT = { timeout: 30_000, interval: 100 };
const NAME = "beach.jpg";

const albums: OriginalsAlbum[] = [];
afterEach(async () => {
  await Promise.all(albums.splice(0).map(({ net }) => net.destroy()));
});

it("tells the phone what was cleared on the computer, and that it is back", async () => {
  const album = await originalsAlbum();
  albums.push(album);
  const { ada, net } = album;
  await addTo(ada, { name: NAME, bytes: photoOf(500, 1) });
  const server = new FakeLoopbackServer();
  const macPeer = await net.peer("Mac", undefined, {
    isUnmetered: true,
    server,
  } as unknown as Parameters<typeof net.peer>[2]);
  const [shown, adding] = await Promise.all([
    macPeer.store.computers(),
    ada.peer.store.computers(),
  ]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  expect(
    adding.add({ secret: code.secret, computer: code.computer, name: code.name }),
  ).toBeUndefined();
  function saves() {
    return adding.read().computers[0]?.saves;
  }
  await expect.poll(saves, WAIT).toEqual({ photosLeft: 0, albumsLeft: 0 });

  const { folders } = await macPeer.store.folders();
  const mac = { peer: macPeer, server, folderId: folders[0]?.id ?? "" };
  await untilPhoto(mac, { name: NAME, isReady: ({ mark }) => mark === "elsewhere" });
  await eventually(
    async () => (await macPeer.store.clearSpace({ folderId: mac.folderId }))[1],
    (result) => result?.cleared === 1,
    "the photo cleared on the computer",
  );
  await expect.poll(saves, WAIT).toEqual({ photosLeft: 0, albumsLeft: 0, notKept: 1 });
  const [saved] = (await macPeer.store.savedAlbums()).albums;
  expect([saved?.photos, saved?.left, saved?.notKept]).toEqual([1, 0, 1]);

  // Somebody opens it on the computer, which fetches it again.
  const { url } = await untilPhoto(mac, { name: NAME, isReady: ({ url: found }) => !!found });
  expect((await load(mac, url)).status).toBe(200);
  await expect.poll(saves, WAIT).toEqual({ photosLeft: 0, albumsLeft: 0 });
}, 120_000);
