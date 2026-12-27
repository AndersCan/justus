/** Real phones: somebody gets into an Originals album through the home computer while the Admin's phone is off. */
import { afterEach, expect, it } from "vite-plus/test";
import { identityOf } from "./help-messages.ts";
import { addTo, load, type OriginalsAlbum, originalsAlbum, untilPhoto } from "./originals-album.ts";
import { photoOf } from "./originals-files.ts";
import { ok } from "./p2p-old-drives.helpers.ts";
import { albumIn, type Peer } from "./p2p-scenarios.ts";
import { eventually } from "./real-peers.ts";

const NAME = "beach.jpg";
const albums: OriginalsAlbum[] = [];

afterEach(async () => {
  await Promise.all(albums.splice(0).map(({ net }) => net.destroy()));
});

async function helperOf({ store }: Peer) {
  const { folders } = await store.folders();
  return folders[0]?.helper;
}

it("gives a new person the untouched photo from the computer, and tells them the album keeps originals", async () => {
  const album = await originalsAlbum();
  albums.push(album);
  const { ada, net } = album;
  const mac = await album.join("Mac");
  const bytes = photoOf(3_000, 1);
  await addTo(ada, { name: NAME, bytes });
  // Opened there once, the photo stays on the computer.
  await load(mac, (await untilPhoto(mac, { name: NAME })).url);
  await untilPhoto(mac, { name: NAME, isReady: ({ holders }) => holders?.here === true });
  await ok(ada.peer.store.setHelper({ identity: identityOf(mac.peer) }));
  await eventually(
    () => helperOf(ada.peer),
    (helper) => helper?.state === "ready",
    "the computer to be ready",
  );
  const { folders } = await ada.peer.store.folders();
  const { invite, shareKey = "" } = folders[0] ?? {};
  const link = { code: invite?.code ?? "", owner: identityOf(ada.peer) };
  await ada.peer.stop();

  const zoe = await net.peer("Zoe");
  await ok(zoe.store.ask(link));
  const isAsked = async () => mac.peer.events.some(({ event }) => event === "helper.ask");
  await eventually(isAsked, Boolean, "the ask on the computer");
  await zoe.stop();

  const adaAgain = await album.restart(ada);
  const { requests } = await eventually(
    () => adaAgain.peer.store.requests(),
    (waiting) => waiting.requests.length === 1,
    "the ask on the Admin's phone",
  );
  const { requesterKey = "", requesterIdentity: askedBy } = requests[0] ?? {};
  await ok(adaAgain.peer.store.respond(ada.folderId, requesterKey, true, "member", { askedBy }));
  await eventually(
    () => helperOf(adaAgain.peer),
    (helper) => helper?.answersOnTheWay === 0,
    "the computer to have the answer",
  );
  await adaAgain.peer.stop();

  const back = await album.restart({ ...ada, peer: zoe });
  const joined = await eventually(
    () => albumIn(back.peer.store, shareKey),
    (found) => found?.role === "member" && found.kind === "originals",
    "the album on Zoe's phone",
  );
  const phone = { ...back, folderId: joined?.id ?? "" };
  const photo = await untilPhoto(phone, { name: NAME });
  expect(photo.original).toMatchObject({ format: "jpeg", bytes: bytes.length });
  const { body } = await load(phone, photo.url);
  expect(Buffer.from(body).equals(bytes)).toBe(true);
}, 240_000);
