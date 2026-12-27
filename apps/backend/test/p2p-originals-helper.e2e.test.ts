/** Real phones: somebody gets into an Originals album through the home computer while the Admin's phone is off. */
import type { Member } from "../../../packages/core/src/photos/types.ts";
import { afterEach, expect, it } from "vite-plus/test";
import { identityOf } from "./help-messages.ts";
import {
  addTo,
  load,
  type OriginalsAlbum,
  originalsAlbum,
  type Phone,
  untilPhoto,
} from "./originals-album.ts";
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

async function clearedBy({ peer, folderId }: Phone): Promise<number> {
  const { cleared } = await ok(peer.store.clearSpace({ folderId }));
  return cleared;
}

it("gives a new person the untouched photo from the computer, and tells them the album keeps originals", async () => {
  const album = await originalsAlbum({ phones: { Mac: { isUnmetered: true } } });
  albums.push(album);
  const { ada, net } = album;
  const mac = await album.join("Mac");
  await ok(mac.peer.store.setKeepAll({ folderId: mac.folderId, isOn: true, mobileData: false }));
  const bytes = photoOf(3_000, 1);
  await addTo(ada, { name: NAME, bytes });
  // Nobody opens it there: a computer that keeps everything fetches the original itself.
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

it("lets a phone clear its photo only while the computer that has it is on", async () => {
  const album = await originalsAlbum({ phones: { Mac: { isUnmetered: true } } });
  albums.push(album);
  const { ada } = album;
  const mac = await album.join("Mac");
  await ok(ada.peer.store.setHelper({ identity: identityOf(mac.peer) }));
  const bytes = photoOf(300, 1);
  const { photo } = await addTo(ada, { name: NAME, bytes });

  // The computer has not kept it: no yes, so the photo stays.
  expect(await clearedBy(ada)).toBe(0);
  await ok(mac.peer.store.setKeepAll({ folderId: mac.folderId, isOn: true, mobileData: false }));
  await untilPhoto(ada, { name: NAME, isReady: ({ mark }) => mark === "elsewhere" });

  // Its note says it has the photo, but it is off and cannot be asked.
  await mac.peer.stop();
  await eventually(
    () => ada.peer.store.status(),
    ({ members }) => members.every((each: Member) => each.name !== "Mac" || !each.connected),
    "the computer to be away",
  );
  expect(await clearedBy(ada)).toBe(0);
  expect((await load(ada, photo.url)).body.equals(bytes)).toBe(true);

  const again = await album.restart(mac);
  await eventually(
    () => clearedBy(ada),
    (cleared) => cleared === 1,
    "the photo cleared",
  );
  // Cleared here, still whole on the computer, and Ada gets it back from there.
  await again.peer.store.list();
  const back = await untilPhoto(ada, { name: NAME });
  expect((await load(ada, back.url)).body.equals(bytes)).toBe(true);
}, 120_000);
