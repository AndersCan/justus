/** Remove writes the lists and moves nothing: the album keeps its drives and its invite link. */
import { afterEach, expect, it } from "vite-plus/test";
import { addPhoto, ok } from "./p2p-old-drives.helpers.ts";
import { albumIn, type Peer } from "./p2p-scenarios.ts";
import { eventually } from "./real-peers.ts";
import {
  albumOfThree,
  closeAlbums,
  joinAlbum,
  keyOf,
  playable,
  untilLists,
  videoOn,
} from "./video-album.ts";

afterEach(closeAlbums);

/** Each listed photo with the name of who added it; the phone's own are "me". */
async function ownersOn(peer: Peer): Promise<string[]> {
  const photos = await peer.store.list({ all: true });
  return photos.map((p) => `${p.name}:${p.mine ? "me" : p.member?.name}`).toSorted();
}

function movesOn(peers: Peer[]): string[] {
  return peers.flatMap((p) =>
    p.events.map((e) => e.event).filter((event) => event.startsWith("move.")),
  );
}

async function deletePhoto(peer: Peer, name: string): Promise<void> {
  const photo = (await peer.store.list({ all: true })).find((p) => p.name === name);
  if (!photo) throw new Error(`${peer.name} does not list ${name}`);
  await ok(peer.store.remove(photo.id, photo.folderId));
}

it("two Removes in a row change the lists only, and the album goes on as before", async () => {
  const {
    net,
    admin,
    joiner: ben,
    third,
    folderId,
    joinerFolderId,
    thirdFolderId,
  } = await albumOfThree();
  let cy = third;
  const dee = await joinAlbum({ net, admin, name: "Dee" });
  const eve = await joinAlbum({ net, admin, name: "Eve" });
  const before = await albumIn(admin.store, (await admin.store.folders()).folders[0]!.shareKey);
  await addPhoto(ben, joinerFolderId, "b1.jpg", 20);
  await addPhoto(cy, thirdFolderId, "c1.jpg", 30);
  await addPhoto(cy, thirdFolderId, "c2.jpg", 31);
  await addPhoto(dee.peer, dee.folderId, "d1.jpg", 40);
  await addPhoto(eve.peer, eve.folderId, "e1.jpg", 50);
  await ok(cy.store.addVideo(videoOn(cy, { name: "film.mp4", folderId: thirdFolderId })));
  const everything = ["a.jpg", "b1.jpg", "c1.jpg", "c2.jpg", "d1.jpg", "e1.jpg", "film.mp4"];
  for (const peer of [admin, ben, cy, dee.peer, eve.peer]) await untilLists(peer, everything);
  for (const peer of [ben, eve.peer]) {
    await eventually(
      () => playable(peer),
      (videos) => videos.every((v) => v.isWhole),
      `${peer.name} plays the video`,
    );
  }

  await ok(admin.store.removeMember(folderId, await keyOf(admin, "Dee")));
  await ok(admin.store.removeMember(folderId, await keyOf(admin, "Eve")));

  const staying = ["a.jpg", "b1.jpg", "c1.jpg", "c2.jpg", "film.mp4"];
  for (const peer of [admin, ben, cy]) await untilLists(peer, staying);
  const after = (await admin.store.folders()).folders[0];
  expect(after?.shareKey).toBe(before?.shareKey);
  expect(after?.invite?.code).toBe(before?.invite?.code);
  expect(await ownersOn(admin)).toEqual([
    "a.jpg:me",
    "b1.jpg:Ben",
    "c1.jpg:Cy",
    "c2.jpg:Cy",
    "film.mp4:Cy",
  ]);
  expect(await ownersOn(ben)).toEqual([
    "a.jpg:Ada",
    "b1.jpg:me",
    "c1.jpg:Cy",
    "c2.jpg:Cy",
    "film.mp4:Cy",
  ]);

  // The removed phones are told, and keep what they had in full.
  for (const { peer } of [dee, eve]) {
    await eventually(
      () => peer.store.folders(),
      ({ folders }) => folders[0]?.notice?.kind === "removed",
      `${peer.name} hears it`,
    );
  }
  await untilLists(eve.peer, ["e1.jpg", "film.mp4"]);

  // Someone new comes in through the same link.
  const fay = await joinAlbum({ net, admin, name: "Fay" });
  await untilLists(fay.peer, staying);

  // The same photo again makes no twin.
  await addPhoto(cy, thirdFolderId, "c1.jpg", 30);
  await untilLists(admin, staying);

  // The adder's phone is off, and the video Ben played still plays in full.
  const dir = cy.storageDir;
  await cy.stop();
  expect(await playable(ben)).toEqual([{ name: "film.mp4", isHere: true, isWhole: true }]);
  cy = await net.peer("Cy", dir);
  await untilLists(cy, staying);

  await deletePhoto(cy, "c1.jpg");
  await deletePhoto(admin, "c2.jpg");
  for (const peer of [admin, ben, cy, fay.peer]) {
    await untilLists(peer, ["a.jpg", "b1.jpg", "film.mp4"]);
  }
  expect(movesOn([admin, ben, cy, dee.peer, eve.peer, fay.peer])).toEqual([]);
}, 240_000);
